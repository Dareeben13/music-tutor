"""Tests for token verification.

These sign tokens with a throwaway key pair and serve the matching JWKS from
memory, so nothing here touches Supabase or the network.
"""

import base64
import hashlib
import hmac
import json
import time

import jwt
import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi import HTTPException
from jwt import PyJWKClient

from musictutor import auth

ISSUER = "https://example.supabase.co/auth/v1"
KID = "test-key"
USER_ID = "11111111-2222-3333-4444-555555555555"


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def _jwk(public_key: ec.EllipticCurvePublicKey, kid: str) -> dict:
    numbers = public_key.public_numbers()
    return {
        "kid": kid,
        "kty": "EC",
        "crv": "P-256",
        "alg": "ES256",
        "use": "sig",
        "key_ops": ["verify"],
        "x": _b64(numbers.x.to_bytes(32, "big")),
        "y": _b64(numbers.y.to_bytes(32, "big")),
    }


class _OfflineJWKClient(PyJWKClient):
    """A real client, with the network fetch swapped for a fixed JWKS."""

    def __init__(self, jwks: dict):
        super().__init__("https://example.supabase.co/auth/v1/.well-known/jwks.json")
        self._jwks = jwks

    def fetch_data(self) -> dict:
        return self._jwks


@pytest.fixture(scope="module")
def key() -> ec.EllipticCurvePrivateKey:
    return ec.generate_private_key(ec.SECP256R1())


@pytest.fixture(scope="module")
def client(key) -> _OfflineJWKClient:
    return _OfflineJWKClient({"keys": [_jwk(key.public_key(), KID)]})


def make_token(key, *, kid: str = KID, algorithm: str = "ES256", **overrides) -> str:
    now = int(time.time())
    claims = {
        "iss": ISSUER,
        "sub": USER_ID,
        "aud": "authenticated",
        "role": "authenticated",
        "iat": now,
        "exp": now + 3600,
    }
    claims.update(overrides)
    for empty in [k for k, v in claims.items() if v is None]:
        del claims[empty]
    return jwt.encode(claims, key, algorithm=algorithm, headers={"kid": kid})


def verify(token: str, client) -> auth.AuthedUser:
    return auth.verify_access_token(token, jwk_client=client, expected_issuer=ISSUER)


def test_accepts_a_signed_in_user(key, client):
    user = verify(make_token(key), client)
    assert user.id == USER_ID
    assert user.role == "authenticated"


def test_rejects_an_expired_token(key, client):
    now = int(time.time())
    token = make_token(key, iat=now - 7200, exp=now - 3600)
    with pytest.raises(auth.InvalidToken):
        verify(token, client)


def test_rejects_another_projects_issuer(key, client):
    with pytest.raises(auth.InvalidToken):
        verify(make_token(key, iss="https://attacker.supabase.co/auth/v1"), client)


def test_rejects_a_wrong_audience(key, client):
    with pytest.raises(auth.InvalidToken):
        verify(make_token(key, aud="some-other-api"), client)


def test_rejects_a_signature_from_a_stranger(client):
    other = ec.generate_private_key(ec.SECP256R1())
    with pytest.raises(auth.InvalidToken):
        verify(make_token(other), client)


def test_rejects_an_unknown_key_id(key, client):
    with pytest.raises(auth.InvalidToken):
        verify(make_token(key, kid="not-our-key"), client)


def test_rejects_hs256_signed_with_our_public_key(key, client):
    """The algorithm confusion attack.

    Our public key is published, so anyone can HMAC a token with it. PyJWT
    refuses to encode that, hence the hand-rolled token. It must not verify.
    """
    public_pem = key.public_key().public_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    )
    now = int(time.time())
    header = _b64(json.dumps({"alg": "HS256", "typ": "JWT", "kid": KID}).encode())
    payload = _b64(
        json.dumps(
            {
                "iss": ISSUER,
                "sub": USER_ID,
                "aud": "authenticated",
                "role": "authenticated",
                "iat": now,
                "exp": now + 3600,
            }
        ).encode()
    )
    signed = f"{header}.{payload}".encode()
    signature = _b64(hmac.new(public_pem, signed, hashlib.sha256).digest())

    with pytest.raises(auth.InvalidToken):
        verify(f"{header}.{payload}.{signature}", client)


def test_rejects_a_token_with_no_subject(key, client):
    with pytest.raises(auth.InvalidToken):
        verify(make_token(key, sub=None), client)


def test_rejects_an_anonymous_session(key, client):
    """Anonymous sign-ins also carry role `authenticated`, so check the claim."""
    with pytest.raises(auth.InvalidToken):
        verify(make_token(key, is_anonymous=True), client)


def test_rejects_a_service_role_token(key, client):
    with pytest.raises(auth.InvalidToken):
        verify(make_token(key, role="service_role"), client)


def test_rejects_junk(client):
    for junk in ("", "not-a-jwt", "a.b.c"):
        with pytest.raises(auth.InvalidToken):
            verify(junk, client)


def test_missing_header_is_a_401():
    with pytest.raises(HTTPException) as caught:
        auth.require_user(credentials=None)
    assert caught.value.status_code == 401
    assert caught.value.headers["WWW-Authenticate"] == "Bearer"


def test_a_bad_token_is_a_401_not_a_crash(monkeypatch):
    def refuse(_token):
        raise auth.InvalidToken("nope")

    monkeypatch.setattr(auth, "verify_access_token", refuse)
    credentials = type("Credentials", (), {"credentials": "whatever"})()
    with pytest.raises(HTTPException) as caught:
        auth.require_user(credentials=credentials)
    assert caught.value.status_code == 401


def test_missing_project_url_is_not_an_auth_error(monkeypatch):
    """A missing secret is our mistake, so it must not look like a bad token."""
    monkeypatch.delenv("SUPABASE_URL", raising=False)
    with pytest.raises(RuntimeError):
        auth.project_url()


def test_jwks_url_is_built_from_the_project_url(monkeypatch):
    monkeypatch.setenv("SUPABASE_URL", "https://example.supabase.co/")
    assert auth.jwks_url() == "https://example.supabase.co/auth/v1/.well-known/jwks.json"

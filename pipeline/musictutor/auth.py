"""Check the caller's Supabase access token on the pipeline's web endpoints.

Every endpoint that does work expects the signed-in user's Supabase access
token in an `Authorization: Bearer` header. We verify the signature against the
project's public JWKS, so the pipeline holds no shared secret for this and the
service key never goes near the request path.

Endpoints take the user id from the verified token, never from the request
body, so a caller cannot name someone else's account.
"""

from __future__ import annotations

import functools
import logging
import os
from dataclasses import dataclass
from typing import Annotated

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jwt import PyJWKClient, PyJWKClientError

logger = logging.getLogger(__name__)

# Asymmetric only. Naming the algorithms is what stops someone handing us an
# HS256 token signed with the public key we publish: a verifier that trusts the
# token header's own `alg` would accept it.
ALLOWED_ALGORITHMS = ("ES256", "RS256")

# Supabase stamps every signed-in user's token with these two.
EXPECTED_AUDIENCE = "authenticated"
EXPECTED_ROLE = "authenticated"

# Supabase's edge caches the JWKS for 10 minutes and warns against holding it
# longer, so that a revoked signing key stops working soon after. Five minutes
# sits inside that and still spares us a fetch per request.
JWKS_CACHE_SECONDS = 300

# Small allowance for clock drift between Supabase and the Modal container.
LEEWAY_SECONDS = 10


class InvalidToken(Exception):
    """The token is missing, malformed, expired, or not from this project."""


@dataclass(frozen=True)
class AuthedUser:
    """The caller, as the token describes them. `id` matches jobs.user_id."""

    id: str
    role: str


def project_url() -> str:
    """The Supabase project URL, from the `supabase` Modal secret."""
    url = os.environ.get("SUPABASE_URL")
    if not url:
        # A deploy-time mistake, not a bad request, so it must not read as a 401.
        raise RuntimeError("SUPABASE_URL is unset. Attach the `supabase` Modal secret.")
    return url.rstrip("/")


def issuer() -> str:
    return f"{project_url()}/auth/v1"


def jwks_url() -> str:
    return f"{issuer()}/.well-known/jwks.json"


@functools.cache
def _default_jwk_client() -> PyJWKClient:
    """One client per container, so warm containers reuse the cached keys."""
    return PyJWKClient(jwks_url(), cache_keys=True, lifespan=JWKS_CACHE_SECONDS)


def verify_access_token(
    token: str,
    *,
    jwk_client: PyJWKClient | None = None,
    expected_issuer: str | None = None,
) -> AuthedUser:
    """Return the user the token names, or raise `InvalidToken`.

    The arguments are injectable so the tests can verify against a throwaway
    key pair instead of reaching the network.
    """
    client = jwk_client if jwk_client is not None else _default_jwk_client()
    try:
        signing_key = client.get_signing_key_from_jwt(token)
        claims = jwt.decode(
            token,
            signing_key.key,
            algorithms=list(ALLOWED_ALGORITHMS),
            audience=EXPECTED_AUDIENCE,
            issuer=expected_issuer if expected_issuer is not None else issuer(),
            leeway=LEEWAY_SECONDS,
            options={"require": ["exp", "iat", "sub", "aud", "iss"]},
        )
    except (jwt.PyJWTError, PyJWKClientError) as exc:
        raise InvalidToken(str(exc)) from exc

    # Anonymous sign-ins also carry role `authenticated`, so the role alone does
    # not prove somebody signed in. Reject them: jobs belong to real accounts.
    if claims.get("is_anonymous") is True:
        raise InvalidToken("anonymous sessions cannot run jobs")

    role = claims.get("role")
    if role != EXPECTED_ROLE:
        # Keeps service-key tokens out of the user-facing endpoints.
        raise InvalidToken(f"unexpected role {role!r}")

    user_id = claims.get("sub")
    if not user_id:
        raise InvalidToken("token names no subject")

    return AuthedUser(id=user_id, role=role)


_bearer_scheme = HTTPBearer(auto_error=False, description="Supabase access token")


def _unauthorized() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="A valid Supabase access token is required.",
        headers={"WWW-Authenticate": "Bearer"},
    )


def require_user(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer_scheme)],
) -> AuthedUser:
    """FastAPI dependency: the signed-in caller, or a 401."""
    if credentials is None:
        raise _unauthorized()
    try:
        return verify_access_token(credentials.credentials)
    except InvalidToken as exc:
        # The reason goes to the logs. The caller gets one flat answer, so a
        # probe learns nothing about why a given token failed.
        logger.warning("rejected token: %s", exc)
        raise _unauthorized() from exc


# What an endpoint annotates its caller with: `def endpoint(user: CurrentUser)`.
CurrentUser = Annotated[AuthedUser, Depends(require_user)]

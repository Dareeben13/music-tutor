import typing

import pytest

import musictutor


def test_package_imports():
    assert musictutor.__version__


def test_modal_app_defines_functions():
    from musictutor import app

    assert app.app.name == "music-tutor"
    for fn in (
        "create_job",
        "start_job",
        "extract_audio",
        "separate_stems_demo",
        "demo_job",
        "health",
    ):
        assert hasattr(app, fn)


def depends_on_require_user(endpoint) -> bool:
    """Whether one endpoint takes its caller from a verified token.

    Modal keeps the wrapped function on a private attribute, so this skips
    rather than fails if a Modal upgrade moves it.

    The hints are resolved rather than read raw. `from __future__ import
    annotations` anywhere in app.py turns every annotation in the module into a
    string, and a check that reads them raw then reports that no endpoint is
    protected, which is alarming and wrong.
    """
    from musictutor.auth import require_user

    fn = getattr(endpoint, "_raw_f_", None)
    if fn is None:
        pytest.skip("Modal no longer exposes the wrapped function here")
    hints = typing.get_type_hints(fn, include_extras=True)
    return any(
        getattr(meta, "dependency", None) is require_user
        for hint in hints.values()
        for meta in getattr(hint, "__metadata__", ())
    )


def test_working_endpoints_require_a_user():
    """health stays open; anything that spends money or touches a row does not.

    The live check is a POST to the deployed endpoint without a token, which
    must come back 401.
    """
    from musictutor import app

    for endpoint in (app.create_job, app.start_job, app.demo_job):
        assert depends_on_require_user(endpoint), endpoint


def test_health_stays_open():
    from musictutor import app

    assert not depends_on_require_user(app.health)

import musictutor


def test_package_imports():
    assert musictutor.__version__


def test_modal_app_defines_functions():
    from musictutor import app

    assert app.app.name == "music-tutor"
    # The three functions the skeleton promises: a GPU job, its trigger, and health.
    for fn in ("separate_stems_demo", "demo_job", "health"):
        assert hasattr(app, fn)


def test_working_endpoints_require_a_user():
    """health stays open; anything that spends money does not.

    Modal keeps the wrapped function on a private attribute, so this skips
    rather than fails if a Modal upgrade moves it. The live check is a POST to
    the deployed endpoint without a token, which must come back 401.
    """
    import inspect

    import pytest

    from musictutor import app
    from musictutor.auth import require_user

    def depends_on_require_user(endpoint) -> bool:
        fn = getattr(endpoint, "_raw_f_", None)
        if fn is None:
            pytest.skip("Modal no longer exposes the wrapped function here")
        return any(
            getattr(meta, "dependency", None) is require_user
            for p in inspect.signature(fn).parameters.values()
            for meta in getattr(p.annotation, "__metadata__", ())
        )

    assert depends_on_require_user(app.demo_job)
    assert not depends_on_require_user(app.health)

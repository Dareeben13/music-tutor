import musictutor


def test_package_imports():
    assert musictutor.__version__


def test_modal_app_defines_functions():
    """The Modal half: the API mount, and the work it hands off to.

    The endpoints themselves are musictutor.api's business and are tested
    there, against a real FastAPI app rather than through Modal's wrappers.
    """
    from musictutor import app

    assert app.app.name == "music-tutor"
    for fn in ("api", "extract_audio", "separate_stems_demo"):
        assert hasattr(app, fn)

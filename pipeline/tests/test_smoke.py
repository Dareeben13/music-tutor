import musictutor


def test_package_imports():
    assert musictutor.__version__


def test_modal_app_defines_functions():
    from musictutor import app

    assert app.app.name == "music-tutor"
    # The three functions the skeleton promises: a GPU job, its trigger, and health.
    for fn in ("separate_stems_demo", "demo_job", "health"):
        assert hasattr(app, fn)

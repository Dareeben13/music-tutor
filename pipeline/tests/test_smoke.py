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
    for fn in ("api", "extract_audio", "separate_stems", "transcribe_stem", "arrange_notes"):
        assert hasattr(app, fn)


def test_no_image_builds_after_its_local_files():
    """Modal refuses this, and it is the mistake that is easy to make.

    `add_local_python_source` has to be the last step of an image, so a build
    step added underneath it fails at deploy rather than here. The check is
    Modal's own; this just runs it on every image before anyone waits for a
    container to tell them.
    """
    from musictutor import app

    for name in ("api_image", "media_image", "gpu_image", "transcribe_image"):
        getattr(app, name)._assert_no_mount_layers()

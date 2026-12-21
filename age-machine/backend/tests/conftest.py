import pytest


@pytest.fixture(autouse=True)
def am_home(tmp_path, monkeypatch):
    home = tmp_path / "home"
    monkeypatch.setenv("AGEMACHINE_HOME", str(home))
    return home

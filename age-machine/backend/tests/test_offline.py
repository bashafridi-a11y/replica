import os
import socket
import threading

import pytest

from agemachine import config, offline


def test_env_vars_set():
    offline.install()
    for k in ("HF_HUB_OFFLINE", "TRANSFORMERS_OFFLINE", "HF_DATASETS_OFFLINE",
              "HF_HUB_DISABLE_TELEMETRY", "DO_NOT_TRACK"):
        assert os.environ[k] == "1"


def test_blocks_external():
    offline.install()
    with pytest.raises(offline.OfflineViolation):
        socket.create_connection(("93.184.216.34", 80), timeout=1)


def test_blocks_external_raw_socket():
    offline.install()
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        with pytest.raises(offline.OfflineViolation):
            s.connect(("8.8.8.8", 53))
    finally:
        s.close()


def test_allows_loopback():
    offline.install()
    srv = socket.socket()
    srv.bind(("127.0.0.1", 0))
    srv.listen(1)
    port = srv.getsockname()[1]
    t = threading.Thread(target=lambda: srv.accept()[0].close())
    t.start()
    c = socket.create_connection(("127.0.0.1", port), timeout=2)
    c.close()
    t.join(2)
    srv.close()


def test_install_idempotent():
    offline.install()
    first = socket.socket.connect
    offline.install()
    assert socket.socket.connect is first


def test_settings_roundtrip(am_home):
    s = config.Settings(low_memory=True, storage_dir="/x y")
    config.save_settings(s)
    assert (am_home / "settings.json").exists()
    assert config.load_settings() == s

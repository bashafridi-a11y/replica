import socket

from agemachine import main


def test_port_in_use_message(capsys):
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    s.listen(1)
    port = s.getsockname()[1]
    try:
        assert main.port_in_use(port) is True
    finally:
        s.close()
    assert main.port_in_use(port) is False

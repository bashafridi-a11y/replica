"""Keep Age Machine offline.

Import this first. ``install()`` sets the libraries' offline/no-telemetry
switches and patches the socket layer so that any connection to a
non-loopback address raises ``OfflineViolation`` (strict) or is logged.
Host names other than "localhost" are refused without resolving them, so
not even a DNS lookup leaves the machine.
"""
from __future__ import annotations

import ipaddress
import logging
import os
import socket

log = logging.getLogger("agemachine.offline")

OFFLINE_ENV = {
    "HF_HUB_OFFLINE": "1",
    "TRANSFORMERS_OFFLINE": "1",
    "HF_DATASETS_OFFLINE": "1",
    "HF_HUB_DISABLE_TELEMETRY": "1",
    "DO_NOT_TRACK": "1",
    "DISABLE_TELEMETRY": "1",
    "GRADIO_ANALYTICS_ENABLED": "False",
}


class OfflineViolation(ConnectionRefusedError):
    def __init__(self, host: object):
        super().__init__(
            f"Age Machine works offline and blocked a connection to {host!r}."
        )
        self.host = host


_state = {"installed": False, "strict": True}
_orig_connect = socket.socket.connect
_orig_connect_ex = socket.socket.connect_ex


def _is_local(address: object, family: int) -> bool:
    if family == getattr(socket, "AF_UNIX", object()):
        return True
    if not isinstance(address, tuple) or not address:
        return False
    host = address[0]
    if isinstance(host, bytes):
        host = host.decode(errors="replace")
    if host in ("localhost", ""):
        return True
    try:
        return ipaddress.ip_address(str(host).split("%")[0]).is_loopback
    except ValueError:
        return False


def _check(sock: socket.socket, address: object) -> None:
    if _is_local(address, sock.family):
        return
    if _state["strict"]:
        raise OfflineViolation(address[0] if isinstance(address, tuple) else address)
    log.warning("Offline guard: connection to %r attempted", address)


def _connect(self, address):  # type: ignore[no-untyped-def]
    _check(self, address)
    return _orig_connect(self, address)


def _connect_ex(self, address):  # type: ignore[no-untyped-def]
    _check(self, address)
    return _orig_connect_ex(self, address)


def install(strict: bool = True) -> None:
    """Idempotent. Call before importing any ML library."""
    os.environ.update(OFFLINE_ENV)
    _state["strict"] = strict
    if _state["installed"]:
        return
    socket.socket.connect = _connect  # type: ignore[method-assign]
    socket.socket.connect_ex = _connect_ex  # type: ignore[method-assign]
    _state["installed"] = True

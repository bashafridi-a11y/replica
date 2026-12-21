"""Keep Age Machine offline.

Import this first. ``install()`` sets the libraries' offline/no-telemetry
switches and patches the socket layer so that any connection to a
non-loopback address, any UDP send to one, and any DNS lookup of a name other
than "localhost" raise ``OfflineViolation`` (strict) or are logged.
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
_orig_sendto = socket.socket.sendto
_orig_sendmsg = getattr(socket.socket, "sendmsg", None)
_orig_getaddrinfo = socket.getaddrinfo
_orig_gethostbyname = socket.gethostbyname
_orig_gethostbyname_ex = socket.gethostbyname_ex


def _local_name(host: object) -> bool:
    if host is None:
        return True  # wildcard / passive bind, no lookup
    if isinstance(host, bytes):
        host = host.decode(errors="replace")
    return _is_local((str(host), 0), socket.AF_INET)


def _refuse(target: object) -> None:
    if _state["strict"]:
        raise OfflineViolation(target)
    log.warning("Offline guard: network use of %r attempted", target)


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
    if not _is_local(address, sock.family):
        _refuse(address[0] if isinstance(address, tuple) else address)


def _connect(self, address):  # type: ignore[no-untyped-def]
    _check(self, address)
    return _orig_connect(self, address)


def _connect_ex(self, address):  # type: ignore[no-untyped-def]
    _check(self, address)
    return _orig_connect_ex(self, address)


def _sendto(self, data, *args):  # type: ignore[no-untyped-def]
    address = args[-1]
    _check(self, address)
    return _orig_sendto(self, data, *args)


def _sendmsg(self, buffers, ancdata=(), flags=0, address=None):  # type: ignore[no-untyped-def]
    if address is not None:
        _check(self, address)
        return _orig_sendmsg(self, buffers, ancdata, flags, address)
    return _orig_sendmsg(self, buffers, ancdata, flags)


def _getaddrinfo(host, *args, **kwargs):  # type: ignore[no-untyped-def]
    if not _local_name(host):
        _refuse(host)
    return _orig_getaddrinfo(host, *args, **kwargs)


def _gethostbyname(host):  # type: ignore[no-untyped-def]
    if not _local_name(host):
        _refuse(host)
    return _orig_gethostbyname(host)


def _gethostbyname_ex(host):  # type: ignore[no-untyped-def]
    if not _local_name(host):
        _refuse(host)
    return _orig_gethostbyname_ex(host)


def install(strict: bool = True) -> None:
    """Idempotent. Call before importing any ML library."""
    os.environ.update(OFFLINE_ENV)
    _state["strict"] = strict
    if _state["installed"]:
        return
    socket.socket.connect = _connect  # type: ignore[method-assign]
    socket.socket.connect_ex = _connect_ex  # type: ignore[method-assign]
    socket.socket.sendto = _sendto  # type: ignore[method-assign]
    if _orig_sendmsg is not None:
        socket.socket.sendmsg = _sendmsg  # type: ignore[method-assign]
    socket.getaddrinfo = _getaddrinfo  # type: ignore[assignment]
    socket.gethostbyname = _gethostbyname  # type: ignore[assignment]
    socket.gethostbyname_ex = _gethostbyname_ex  # type: ignore[assignment]
    _state["installed"] = True

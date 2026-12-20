import os
import sys


def connect_test():
    endpoint = os.environ.pop("KONTUR_TEST_SOCKET", None)
    if not endpoint or sys.gettrace() is not None:
        return

    import atexit
    import json
    import socket
    from _kontur_trace import observe

    channel = socket.socket(socket.AF_UNIX)
    channel.settimeout(1.5)
    channel.connect(endpoint)
    hello = json.dumps({"cwd": os.getcwd()})
    channel.sendall((hello + "\n").encode())
    with channel.makefile("rb") as stream:
        config = json.loads(stream.readline(2_000_000))
    channel.settimeout(0.1)
    connected = True

    def send(frame):
        nonlocal connected
        if not connected:
            return
        try:
            channel.sendall((json.dumps(frame) + "\n").encode())
        except (OSError, ValueError):
            connected = False
            channel.close()

    atexit.register(send, {"done": True})
    observe(config, send)


try:
    connect_test()
except (ImportError, OSError, ValueError, KeyError):
    pass

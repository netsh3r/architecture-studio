import glob
import json
import math
import os
import re
import sys
import threading
import unittest


def scalar_fields(fields, sensitive, prefix=""):
    result = {}
    for key, value in fields.items():
        if len(result) >= 32:
            break
        if type(key) is not str or key.startswith("__") or sensitive.search(key):
            continue
        name = prefix + key[:80]
        if type(value) is str:
            result[name] = value[:160]
        elif type(value) is float and not math.isfinite(value):
            result[name] = str(value)
        elif type(value) is int and value.bit_length() > 53:
            result[name] = str(value) if value.bit_length() < 512 else "…"
        elif type(value) in (bool, int, float) or value is None:
            result[name] = value
        elif not prefix and type(value) is dict:
            nested = scalar_fields(value, sensitive, name + ".")
            result.update(nested)
    return dict(list(result.items())[:32])


def observe(config, send):
    files = {os.path.join(config["root"], file): file for file in config["files"]}
    sensitive = re.compile(config["sensitive"], re.I)
    count = 0

    def position(frame):
        file = frame and files.get(frame.f_code.co_filename)
        if file:
            return {"file": file, "line": frame.f_lineno}

    def trace(frame, event, arg):
        nonlocal count
        point = position(frame)
        if not point or count >= 1200:
            return None
        if event == "line":
            snapshot = {
                **point,
                "caller": position(frame.f_back),
                "name": frame.f_code.co_name,
                "start": frame.f_code.co_firstlineno,
                "thread": threading.get_ident(),
                "depth": str(id(frame)),
                "values": scalar_fields(frame.f_locals, sensitive),
            }
            send(snapshot)
            count += 1
            if count == 1200:
                send({"truncated": True})
        return trace

    threading.settrace(trace)
    sys.settrace(trace)


def main():
    config = json.load(sys.stdin)
    channel = os.fdopen(3, "w", encoding="utf-8", buffering=1)
    sys.path[0] = os.getcwd()

    def send(frame):
        print(json.dumps(frame), file=channel)

    file = config["file"]
    observe(config, send)
    if config["framework"] == "pytest":
        import pytest

        sys.exit(pytest.main(["-q", file]))

    arguments = ["unittest", "discover", "-s", os.path.dirname(file)]
    arguments.extend(["-p", glob.escape(os.path.basename(file))])
    unittest.main(module=None, argv=arguments)


if __name__ == "__main__":
    main()

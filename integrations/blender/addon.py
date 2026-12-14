"""Activate Blender Lab only during a single background session."""
import os
from pathlib import Path
import sys
import time

sys.dont_write_bytecode = True
sys.path.insert(0, sys.argv[-2])
from blender_mcp_addon import mcp_to_blender_server as bridge


def disconnected():
    # The supervisor is the only process with the write side of this pipe.
    if os.name == "nt":
        import ctypes
        import msvcrt
        pipe = ctypes.c_void_p(msvcrt.get_osfhandle(0))
        return not ctypes.windll.kernel32.PeekNamedPipe(pipe, None, 0, None, None, None)
    import select
    return bool(select.select([0], [], [], 0)[0])


bridge.start("127.0.0.1", 0)
try:
    # v1.0.3 exposes no port getter. Resolve the OS-assigned port only after bind().
    ready = Path(sys.argv[-1])
    tmp = ready.with_suffix(".tmp")
    tmp.write_text(str(bridge._state.sock.getsockname()[1]), "ascii")
    tmp.rename(ready)
    last = time.monotonic()
    while not disconnected() and time.monotonic() - last < 900:
        if bridge.poll_blocking(timeout=0.25):
            last = time.monotonic()
finally:
    bridge.stop()

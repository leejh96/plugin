"""Launch Blender Lab stdio MCP and open a private scene on first use."""
from contextlib import contextmanager, ExitStack
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Lock
import time

root, blender = map(Path, sys.argv[1:3])
sys.path[:0] = [str(root / "src/mcp"), str(root / "deps")]
if os.name == "nt":
    # pip --target does not process pywin32.pth. Resolve its package and DLL paths locally.
    sys.path[2:2] = [str(root / "deps" / part) for part in ("win32", "win32/lib", "Pythonwin")]
    dll_dir = os.add_dll_directory(str(root / "deps/pywin32_system32"))

import blmcp
from blmcp.tools_helpers import connection
from blmcp.tools import execute_blender_code  # preflight actual imports before publication

if sys.argv[3:] == ["check"]:
    sys.exit(0)


@contextmanager
def scene(work: Path):
    ready = work / "port"
    ready.unlink(missing_ok=True)
    child = subprocess.Popen(
        [str(blender), "--background", "--factory-startup", "--disable-autoexec",
         "--python-exit-code", "1", "--python", str(Path(__file__).with_name("addon.py")),
         "--", str(root / "src/addon"), str(ready)],
        stdin=subprocess.PIPE, stdout=sys.stderr, stderr=sys.stderr,
    )
    try:
        end = time.monotonic() + 40
        while not ready.exists():
            if child.poll() is not None or time.monotonic() >= end:
                raise RuntimeError("Background Blender did not start its add-on")
            time.sleep(0.05)
        yield child, int(ready.read_text("ascii"))
    finally:
        child.stdin.close()
        try:
            child.wait(timeout=4)
        except subprocess.TimeoutExpired:
            child.terminate()
            child.wait(timeout=5)


def run(work: Path) -> int:
    os.chdir(work)
    for name in ("RESOURCES", "CONFIG", "SCRIPTS", "EXTENSIONS", "DATAFILES", "CACHE"):
        os.environ["BLENDER_USER_" + name] = str(work / name)
    os.environ.update(BLENDER_PATH=str(blender), BLENDER_MCP_HOST="127.0.0.1", BLENDER_MCP_PORT="0")
    with ExitStack() as stack:
        lock = Lock()
        active = None

        # Blender Lab v1.0.3 resolves this for each scene request, not for tools/list.
        def private_endpoint():
            nonlocal active
            with lock:
                if active is not None and active[0].poll() is not None:
                    stack.close()
                    active = None
                    raise RuntimeError("Blender session ended. Next call opens a fresh scene. Reload saved work.")
                if active is None:
                    active = stack.enter_context(scene(work))
                return "127.0.0.1", active[1]

        connection.get_connection_params = private_endpoint
        sys.argv = ["blender-mcp", "--transport", "stdio"]
        return blmcp.main()


with TemporaryDirectory(prefix="design-master-blender-") as temp:
    sys.exit(run(Path(temp)))

"""Launch the unmodified Blender Lab stdio MCP inside a disposable profile."""
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import time

root, blender = map(Path, sys.argv[1:3])
sys.path[:0] = [str(root / "src/mcp"), str(root / "deps")]
if os.name == "nt":
    # pip --target does not process pywin32.pth. Resolve its package and DLL paths locally.
    sys.path[2:2] = [str(root / "deps" / part) for part in ("win32", "win32/lib", "Pythonwin")]
    dll_dir = os.add_dll_directory(str(root / "deps/pywin32_system32"))

import blmcp
from blmcp.tools import execute_blender_code  # preflight actual imports before publication

if sys.argv[3:] == ["check"]:
    sys.exit(0)


def run(work: Path) -> int:
    os.chdir(work)
    # The child must never pick up the artist's live session or startup file.
    for name in ("RESOURCES", "CONFIG", "SCRIPTS", "EXTENSIONS", "DATAFILES", "CACHE"):
        os.environ["BLENDER_USER_" + name] = str(work / name)
    os.environ.update(BLENDER_PATH=str(blender), BLENDER_MCP_HOST="127.0.0.1")
    ready = work / "port"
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
        os.environ["BLENDER_MCP_PORT"] = ready.read_text("ascii")
        sys.argv = ["blender-mcp", "--transport", "stdio"]
        return blmcp.main()
    finally:
        child.stdin.close()
        try:
            child.wait(timeout=4)
        except subprocess.TimeoutExpired:
            child.terminate()
            child.wait(timeout=5)


with TemporaryDirectory(prefix="design-master-blender-") as temp:
    sys.exit(run(Path(temp)))

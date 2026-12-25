"""Build standalone dist/Aphelion.exe using PyInstaller."""

from __future__ import annotations

import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).parent.resolve()
ICON = ROOT / "ui" / "aphelion.ico"
VERSION_FILE = ROOT / "version_info.txt"
DIST = ROOT / "dist"
BUILD = ROOT / "build"


def main() -> None:
    if not ICON.is_file():
        subprocess.run([sys.executable, str(ROOT / "make_icon.py")], check=True)

    cmd = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--clean",
        "--onefile",
        "--windowed",
        "--name",
        "Aphelion",
        "--icon",
        str(ICON),
        "--version-file",
        str(VERSION_FILE),
        "--add-data",
        f"{ROOT / 'ui'};ui",
        "--hidden-import",
        "webview.platforms.edgechromium",
        "--hidden-import",
        "clr",
        "--collect-submodules",
        "webview",
        "--hidden-import",
        "psutil",
        "--exclude-module",
        "tkinter",
        "--exclude-module",
        "matplotlib",
        "--exclude-module",
        "numpy",
        "--exclude-module",
        "pandas",
        "--exclude-module",
        "PIL",
        "--exclude-module",
        "pytest",
        str(ROOT / "app.py"),
    ]
    print("Running:", " ".join(cmd))
    subprocess.run(cmd, cwd=str(ROOT), check=True)

    exe = DIST / "Aphelion.exe"
    if not exe.is_file():
        raise FileNotFoundError(f"Expected output not found: {exe}")

    size_mb = exe.stat().st_size / (1024 * 1024)
    print(f"SUCCESS: {exe} ({size_mb:.2f} MB)")

    # Remove intermediate build/ folder to keep scratch tidy
    shutil.rmtree(BUILD, ignore_errors=True)
    spec = ROOT / "Aphelion.spec"
    if spec.is_file():
        spec.unlink()


if __name__ == "__main__":
    main()

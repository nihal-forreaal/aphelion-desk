"""Per-user Windows installer for Aphelion.

Installs Aphelion cleanly to:
  - %LOCALAPPDATA%\\Programs\\Aphelion\\Aphelion.exe (+ Aphelion.ico + uninstall.bat)
  - Start Menu shortcut (so Windows Search shows 'Aphelion', not 'Aphelion.exe')
  - Desktop shortcut
  - Settings -> Apps (HKCU Uninstall registry entry)
And refreshes the Windows shell icon cache so the latest monochrome logo appears immediately.
"""

from __future__ import annotations

import ctypes
import os
import shutil
import subprocess
import sys
import winreg
from pathlib import Path

ROOT = Path(__file__).parent.resolve()
SRC_EXE = ROOT / "dist" / "Aphelion.exe"
SRC_ICO = ROOT / "ui" / "aphelion.ico"

APP_NAME = "Aphelion"
APP_VERSION = "2.2.0"
APP_DESC = "Aphelion AI Coding Studio"
APP_ID = "nihal.aphelion.desktop"
INSTALL_DIR = Path(os.environ["LOCALAPPDATA"]) / "Programs" / APP_NAME
DST_EXE = INSTALL_DIR / "Aphelion.exe"
DST_ICO = INSTALL_DIR / "Aphelion.ico"
UNINSTALL_BAT = INSTALL_DIR / "uninstall.bat"

START_MENU_LNK = (
    Path(os.environ["APPDATA"]) / "Microsoft" / "Windows" / "Start Menu" / "Programs" / "Aphelion.lnk"
)
DESKTOP_LNK = Path.home() / "Desktop" / "Aphelion.lnk"


def _stop_running() -> None:
    subprocess.run(
        ["powershell", "-NoProfile", "-Command", "Get-Process -Name 'Aphelion','Orbit' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue"],
        capture_output=True,
    )


def _create_shortcut(lnk_path: Path, target: Path, icon: Path, desc: str) -> None:
    lnk_path.parent.mkdir(parents=True, exist_ok=True)
    ps = f"""
$ws = New-Object -ComObject WScript.Shell
$sc = $ws.CreateShortcut('{str(lnk_path).replace("'", "''")}')
$sc.TargetPath = '{str(target).replace("'", "''")}'
$sc.WorkingDirectory = '{str(target.parent).replace("'", "''")}'
$sc.IconLocation = '{str(icon).replace("'", "''")},0'
$sc.Description = '{desc.replace("'", "''")}'
$sc.Save()
"""
    subprocess.run(["powershell", "-NoProfile", "-Command", ps], check=True, capture_output=True)


def _write_uninstaller() -> None:
    bat = f"""@echo off
taskkill /F /IM Aphelion.exe >nul 2>&1
del /F /Q "{START_MENU_LNK}" >nul 2>&1
del /F /Q "{DESKTOP_LNK}" >nul 2>&1
reg delete "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\{APP_NAME}" /f >nul 2>&1
rmdir /S /Q "{INSTALL_DIR}" >nul 2>&1
echo Aphelion uninstalled.
"""
    UNINSTALL_BAT.write_text(bat, encoding="utf-8")


def _register_app() -> None:
    key_path = rf"Software\Microsoft\Windows\CurrentVersion\Uninstall\{APP_NAME}"
    size_kb = max(1, DST_EXE.stat().st_size // 1024)
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, key_path) as k:
        winreg.SetValueEx(k, "DisplayName", 0, winreg.REG_SZ, APP_NAME)
        winreg.SetValueEx(k, "DisplayVersion", 0, winreg.REG_SZ, APP_VERSION)
        winreg.SetValueEx(k, "Publisher", 0, winreg.REG_SZ, "nihal-forreaal")
        winreg.SetValueEx(k, "DisplayIcon", 0, winreg.REG_SZ, f"{DST_ICO},0")
        winreg.SetValueEx(k, "InstallLocation", 0, winreg.REG_SZ, str(INSTALL_DIR))
        winreg.SetValueEx(k, "UninstallString", 0, winreg.REG_SZ, f'"{UNINSTALL_BAT}"')
        winreg.SetValueEx(k, "EstimatedSize", 0, winreg.REG_DWORD, size_kb)
        winreg.SetValueEx(k, "NoModify", 0, winreg.REG_DWORD, 1)
        winreg.SetValueEx(k, "NoRepair", 0, winreg.REG_DWORD, 1)
        winreg.SetValueEx(k, "URLInfoAbout", 0, winreg.REG_SZ, "https://github.com/nihal-forreaal/aphelion-desk")


def _refresh_shell_icons() -> None:
    try:
        # Notify Windows Shell that associations / icons changed
        ctypes.windll.shell32.SHChangeNotify(0x08000000, 0x0000, None, None)
    except Exception:
        pass
    try:
        subprocess.run(["ie4uinit.exe", "-show"], capture_output=True)
    except Exception:
        pass


def main() -> None:
    if not SRC_EXE.is_file():
        print(f"Missing {SRC_EXE} — run `python build_exe.py` first.", file=sys.stderr)
        sys.exit(1)

    _stop_running()
    INSTALL_DIR.mkdir(parents=True, exist_ok=True)
    shutil.copy2(SRC_EXE, DST_EXE)
    if SRC_ICO.is_file():
        shutil.copy2(SRC_ICO, DST_ICO)
    _write_uninstaller()
    _create_shortcut(START_MENU_LNK, DST_EXE, DST_ICO, APP_DESC)
    _create_shortcut(DESKTOP_LNK, DST_EXE, DST_ICO, APP_DESC)
    _register_app()
    _refresh_shell_icons()

    print(f"Installed: {DST_EXE}")
    print(f"Start Menu: {START_MENU_LNK}")
    print(f"Desktop:    {DESKTOP_LNK}")
    print("Registered in Windows Settings -> Apps.")


if __name__ == "__main__":
    main()

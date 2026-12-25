"""Aphelion — lightweight native Windows 11 AI coding studio (Edge WebView2)."""

from __future__ import annotations

import ctypes
import os
import sys
import threading
import time
from pathlib import Path

import webview

from backend.agy_bridge import AgyBridge
from backend.api import AphelionAPI
from backend.db import AphelionDB
from backend.discord_rpc import DiscordRPC

APP_USER_MODEL_ID = "nihal.aphelion.desktop"


def resource_path(rel: str) -> Path:
    base = Path(getattr(sys, "_MEIPASS", Path(__file__).parent))
    return base / rel


def _set_windows_app_id() -> None:
    if sys.platform != "win32":
        return
    try:
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(APP_USER_MODEL_ID)
    except Exception:
        pass


def _apply_win11_dark_frame(title: str, icon_path: Path) -> None:
    """Apply native Windows 11 dark titlebar, caption color, border color, and taskbar icon."""
    if sys.platform != "win32":
        return
    try:
        user32 = ctypes.windll.user32
        dwmapi = ctypes.windll.dwmapi
        hwnd = 0
        for _ in range(40):
            hwnd = user32.FindWindowW(None, title)
            if hwnd:
                break
            time.sleep(0.05)
        if not hwnd:
            return

        # DWMWA_USE_IMMERSIVE_DARK_MODE = 20
        dark = ctypes.c_int(1)
        dwmapi.DwmSetWindowAttribute(hwnd, 20, ctypes.byref(dark), ctypes.sizeof(dark))

        # Match caption bar (#141414 -> COLORREF 0x00BBGGRR) and subtle border (#262626)
        caption = ctypes.c_uint32(0x00141414)
        border = ctypes.c_uint32(0x00262626)
        dwmapi.DwmSetWindowAttribute(hwnd, 35, ctypes.byref(caption), ctypes.sizeof(caption))
        dwmapi.DwmSetWindowAttribute(hwnd, 34, ctypes.byref(border), ctypes.sizeof(border))

        # Force crisp icon on titlebar & taskbar
        if icon_path.is_file():
            IMAGE_ICON = 1
            LR_LOADFROMFILE = 0x0010
            LR_DEFAULTSIZE = 0x0040
            WM_SETICON = 0x0080
            hicon_big = user32.LoadImageW(None, str(icon_path), IMAGE_ICON, 32, 32, LR_LOADFROMFILE)
            hicon_sm = user32.LoadImageW(None, str(icon_path), IMAGE_ICON, 16, 16, LR_LOADFROMFILE | LR_DEFAULTSIZE)
            if hicon_big:
                user32.SendMessageW(hwnd, WM_SETICON, 1, hicon_big)
            if hicon_sm:
                user32.SendMessageW(hwnd, WM_SETICON, 0, hicon_sm)
    except Exception:
        pass


def main() -> None:
    _set_windows_app_id()

    db = AphelionDB()
    bridge = AgyBridge()
    rpc = DiscordRPC()
    api = AphelionAPI(db, bridge, rpc)

    ui_index = resource_path("ui/index.html")
    icon_path = resource_path("ui/aphelion.ico")

    window = webview.create_window(
        title="Aphelion",
        url=ui_index.as_uri(),
        js_api=api,
        width=1260,
        height=820,
        min_size=(780, 520),
        background_color="#1B1B1B",
        text_select=True,
    )
    api._attach_window(window)

    def _on_shown() -> None:
        threading.Thread(target=_apply_win11_dark_frame, args=("Aphelion", icon_path), daemon=True).start()

    def _on_closed() -> None:
        api._shutdown()
        db.close()

    window.events.shown += _on_shown
    window.events.closed += _on_closed

    storage_dir = Path(os.environ.get("LOCALAPPDATA") or Path.home()) / "AphelionApp" / "webview"
    storage_dir.mkdir(parents=True, exist_ok=True)

    start_kwargs = {
        "gui": "edgechromium",
        "debug": False,
        "private_mode": False,
        "storage_path": str(storage_dir),
    }
    if icon_path.is_file():
        start_kwargs["icon"] = str(icon_path)

    try:
        webview.start(**start_kwargs)
    finally:
        api._shutdown()
        db.close()


if __name__ == "__main__":
    main()

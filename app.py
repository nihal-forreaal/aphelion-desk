"""Aphelion — lightweight Antigravity-style desktop AI chat workspace (WebView2)."""

from __future__ import annotations

import os
import sys
from pathlib import Path

import webview

from backend.agy_bridge import AgyBridge
from backend.api import AphelionAPI
from backend.db import AphelionDB
from backend.discord_rpc import DiscordRPC


def resource_path(rel: str) -> Path:
    base = Path(getattr(sys, "_MEIPASS", Path(__file__).parent))
    return base / rel


def main() -> None:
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
        width=1220,
        height=800,
        min_size=(760, 520),
        background_color="#131720",
        text_select=True,
    )
    api._attach_window(window)

    def _on_closed() -> None:
        rpc.close()
        bridge.stop_session()
        db.close()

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
        rpc.close()
        bridge.stop_session()
        db.close()


if __name__ == "__main__":
    main()

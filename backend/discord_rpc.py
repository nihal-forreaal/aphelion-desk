"""Pure-Python Discord Rich Presence client (Windows named pipe IPC, zero extra deps)."""

from __future__ import annotations

import json
import os
import struct
import sys
import threading
import time
import uuid
from typing import Any

OP_HANDSHAKE = 0
OP_FRAME = 1
OP_CLOSE = 2


class DiscordRPC:
    """Thread-safe Discord IPC Rich Presence manager."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._pipe: Any = None
        self._enabled = False
        self._client_id = ""
        self._start_ts = int(time.time())
        self._connected = False
        self._status_text = "Off"
        self._last_activity: dict[str, Any] = {
            "details": "Ready to build",
            "state": "Ask mode",
        }
        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        with self._lock:
            if self._thread and self._thread.is_alive():
                return
            self._stop_event.clear()
            self._thread = threading.Thread(target=self._loop, daemon=True)
            self._thread.start()

    def configure(self, enabled: bool, client_id: str) -> dict[str, Any]:
        cid = (client_id or "").strip()
        with self._lock:
            changed = (cid != self._client_id) or (bool(enabled) != self._enabled)
            self._enabled = bool(enabled)
            self._client_id = cid
            if not self._enabled:
                self._status_text = "Off"
                self._disconnect_locked()
            elif not self._client_id:
                self._status_text = "Add Discord App ID"
                self._disconnect_locked()
            elif not self._client_id.isdigit():
                self._status_text = "App ID must be numbers"
                self._disconnect_locked()
            elif changed:
                self._disconnect_locked()
                self._status_text = "Connecting..."
        self.start()
        return self.get_status()

    def update(self, details: str, state: str) -> None:
        with self._lock:
            self._last_activity = {
                "details": (details or "Aphelion")[:128],
                "state": (state or "Active")[:128],
            }
            if self._connected and self._pipe:
                try:
                    self._send_activity_locked()
                except Exception:
                    self._disconnect_locked()
                    self._status_text = "Discord not running"

    def get_status(self) -> dict[str, Any]:
        with self._lock:
            return {
                "enabled": self._enabled,
                "connected": self._connected,
                "status": self._status_text,
                "has_client_id": bool(self._client_id),
            }

    def connect_now(self) -> dict[str, Any]:
        """Attempt an immediate connection and return live status."""
        self._try_connect()
        return self.get_status()

    def close(self) -> None:
        self._stop_event.set()
        with self._lock:
            self._disconnect_locked()
            self._status_text = "Off"

    # --- Internals ---
    def _write_packet(self, pipe: Any, opcode: int, payload: dict[str, Any]) -> None:
        raw = json.dumps(payload).encode("utf-8")
        pipe.write(struct.pack("<II", opcode, len(raw)) + raw)
        pipe.flush()

    def _read_packet(self, pipe: Any) -> tuple[int, dict[str, Any]]:
        hdr = pipe.read(8)
        if not hdr or len(hdr) < 8:
            raise EOFError("Discord pipe closed")
        opcode, length = struct.unpack("<II", hdr)
        data = pipe.read(length)
        if not data:
            raise EOFError("Discord pipe closed")
        return opcode, json.loads(data.decode("utf-8", errors="replace"))

    def _open_pipe(self) -> Any:
        if sys.platform != "win32":
            return None
        for i in range(10):
            path = rf"\\.\pipe\discord-ipc-{i}"
            try:
                return open(path, "r+b", buffering=0)
            except OSError:
                continue
        return None

    def _send_activity_locked(self) -> None:
        if not self._pipe:
            return
        activity = {
            "type": 0,
            "details": self._last_activity["details"],
            "state": self._last_activity["state"],
            "timestamps": {"start": self._start_ts},
            "assets": {
                "large_image": "aphelion",
                "large_text": "Aphelion",
            },
        }
        payload = {
            "cmd": "SET_ACTIVITY",
            "args": {"pid": os.getpid(), "activity": activity},
            "nonce": str(uuid.uuid4()),
        }
        self._write_packet(self._pipe, OP_FRAME, payload)
        # Drain Discord's ACK frame so the named pipe buffer never backs up
        try:
            op, resp = self._read_packet(self._pipe)
            if op == OP_CLOSE or resp.get("evt") == "ERROR":
                msg = ((resp.get("data") or {}).get("message") or resp.get("message") or "Discord closed connection")
                self._status_text = str(msg)[:42]
                raise EOFError(msg)
        except EOFError:
            raise
        except Exception:
            pass

    def _disconnect_locked(self) -> None:
        pipe = self._pipe
        self._pipe = None
        self._connected = False
        if pipe:
            try:
                self._write_packet(pipe, OP_CLOSE, {})
            except Exception:
                pass
            try:
                pipe.close()
            except Exception:
                pass

    def _try_connect(self) -> None:
        with self._lock:
            if not self._enabled or not self._client_id or not self._client_id.isdigit():
                return
            cid = self._client_id

        pipe = self._open_pipe()
        if not pipe:
            with self._lock:
                self._connected = False
                self._status_text = "Discord not running"
            return

        try:
            self._write_packet(pipe, OP_HANDSHAKE, {"v": 1, "client_id": cid})
            op, resp = self._read_packet(pipe)
            if op == OP_CLOSE or resp.get("evt") == "ERROR":
                msg = ((resp.get("data") or {}).get("message") or resp.get("message") or "Invalid App ID")
                pipe.close()
                with self._lock:
                    self._connected = False
                    self._status_text = str(msg)[:42]
                return
            with self._lock:
                if not self._enabled or self._client_id != cid:
                    pipe.close()
                    return
                self._pipe = pipe
                self._connected = True
                self._status_text = "Connected"
                self._send_activity_locked()
        except Exception:
            try:
                pipe.close()
            except Exception:
                pass
            with self._lock:
                self._connected = False
                self._status_text = "Discord not running"

    def _loop(self) -> None:
        while not self._stop_event.is_set():
            with self._lock:
                should_connect = (
                    self._enabled
                    and bool(self._client_id)
                    and self._client_id.isdigit()
                    and not self._connected
                )
            if should_connect:
                self._try_connect()
            self._stop_event.wait(6.0)

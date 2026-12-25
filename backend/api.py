"""pywebview JavaScript API bridge for Aphelion."""

from __future__ import annotations

import json
import threading
import uuid
from pathlib import Path
from typing import Any

import webview

from backend.agy_bridge import AgyBridge, detect_clis
from backend.db import AphelionDB
from backend.discord_rpc import DiscordRPC

MAX_INLINE_BYTES = 400 * 1024  # 400 KB inline text attachment cap
BINARY_EXTS = {
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".bmp", ".svgz",
    ".pdf", ".zip", ".7z", ".rar", ".tar", ".gz", ".exe", ".dll", ".pyd",
    ".mp3", ".wav", ".mp4", ".mov", ".mkv", ".avi", ".woff", ".woff2", ".ttf",
    ".sqlite", ".db", ".bin", ".o", ".pyc",
}


class AphelionAPI:
    def __init__(self, db: AphelionDB, bridge: AgyBridge, rpc: DiscordRPC | None = None) -> None:
        self._db = db
        self._bridge = bridge
        self._rpc = rpc
        self._window: webview.Window | None = None
        self._streaming_lock = threading.Lock()
        self._is_streaming = False
        self._models_cache: list[dict[str, str]] = []
        self._sync_rpc_config()
        self._update_rpc("Ready to build", self._mode_label(db.get_settings().get("default_mode", "plan")))

    def _mode_label(self, mode: str) -> str:
        return "Build mode" if mode in ("accept-edits", "auto") else "Ask mode"

    def _sync_rpc_config(self) -> None:
        if not self._rpc:
            return
        s = self._db.get_settings()
        self._rpc.configure(
            enabled=s.get("discord_rpc_enabled", "true") == "true",
            client_id=s.get("discord_client_id", ""),
        )

    def _update_rpc(self, details: str, state: str) -> None:
        if not self._rpc:
            return
        self._rpc.update(details, state)

    def get_discord_status(self) -> dict[str, Any]:
        if not self._rpc:
            return {"enabled": False, "connected": False, "status": "Off", "has_client_id": False}
        return self._rpc.get_status()

    def _attach_window(self, window: webview.Window) -> None:
        self._window = window

    def _emit(self, payload: dict[str, Any]) -> None:
        win = self._window
        if not win:
            return
        try:
            encoded = json.dumps(payload, ensure_ascii=False)
            win.evaluate_js(f"window.__aphelionEvent && window.__aphelionEvent({encoded});")
        except Exception:
            pass

    # --- Bootstrap & Status ---
    def bootstrap(self) -> dict[str, Any]:
        settings = self._db.get_settings()
        cached_models = self._models_cache
        if not cached_models and settings.get("cached_models_json"):
            try:
                cached_models = json.loads(settings["cached_models_json"])
                self._models_cache = cached_models
            except Exception:
                cached_models = []
        cached_usage: list[dict[str, Any]] = []
        if settings.get("cached_usage_json"):
            try:
                cached_usage = json.loads(settings["cached_usage_json"])
            except Exception:
                cached_usage = []
        return {
            "settings": settings,
            "prompts": self._db.list_prompts(),
            "chats": self._db.list_chats(""),
            "auth": {"cli_found": bool(self._bridge.cli_path()), "signed_in": False, "email": "", "method": ""},
            "models": cached_models,
            "usage": cached_usage,
            "clis": detect_clis(),
            "discord": self.get_discord_status(),
        }

    def refresh_status(self) -> dict[str, Any]:
        """Fast auth check (~0.5s); kicks off models & usage refresh in parallel."""
        auth = self._bridge.get_auth_status()
        if auth.get("signed_in"):
            def _fetch_models() -> None:
                models = self._bridge.list_models()
                if models:
                    self._models_cache = models
                    self._db.update_settings({"cached_models_json": json.dumps(models, ensure_ascii=False)})
                    self._emit({"type": "models_updated", "models": models})

            def _fetch_usage() -> None:
                usage = self._bridge.get_usage()
                if usage:
                    self._db.update_settings({"cached_usage_json": json.dumps(usage, ensure_ascii=False)})
                    self._emit({"type": "usage_updated", "usage": usage})

            threading.Thread(target=_fetch_models, daemon=True).start()
            threading.Thread(target=_fetch_usage, daemon=True).start()
        return {
            "auth": auth,
            "models": self._models_cache,
            "clis": detect_clis(),
        }

    def get_usage(self) -> list[dict[str, Any]]:
        return self._bridge.get_usage()

    def login(self) -> dict[str, Any]:
        def _worker() -> None:
            auth = self._bridge.login_interactive()
            self._emit({"type": "auth_changed", "auth": auth})

        threading.Thread(target=_worker, daemon=True).start()
        return {"started": True}

    def logout(self) -> dict[str, Any]:
        auth = self._bridge.logout()
        self._emit({"type": "auth_changed", "auth": auth})
        return auth

    # --- Settings ---
    def update_settings(self, updates: dict[str, Any]) -> dict[str, str]:
        s = self._db.update_settings(updates or {})
        if any(k in (updates or {}) for k in ("discord_rpc_enabled", "discord_client_id")):
            self._sync_rpc_config()
        if "default_mode" in (updates or {}) and not self._is_streaming:
            self._update_rpc("Ready to build", self._mode_label(s.get("default_mode", "plan")))
        return s

    # --- System prompts ---
    def list_prompts(self) -> list[dict[str, Any]]:
        return self._db.list_prompts()

    def save_prompt(self, name: str, content: str, prompt_id: str | None = None) -> dict[str, Any]:
        return self._db.save_prompt(name, content, prompt_id)

    def delete_prompt(self, prompt_id: str) -> bool:
        return self._db.delete_prompt(prompt_id)

    # --- Chats ---
    def list_chats(self, query: str = "") -> list[dict[str, Any]]:
        return self._db.list_chats(query or "")

    def open_chat(self, chat_id: str) -> dict[str, Any]:
        chat = self._db.get_chat(chat_id)
        if not chat:
            return {"chat": None, "messages": []}
        s = self._db.get_settings()
        share_title = s.get("discord_share_title", "false") == "true"
        details = chat["title"] if share_title else "In a chat"
        self._update_rpc(details, self._mode_label(chat.get("mode") or s.get("default_mode", "plan")))
        return {"chat": chat, "messages": self._db.list_messages(chat_id)}

    def rename_chat(self, chat_id: str, title: str) -> dict[str, Any] | None:
        return self._db.update_chat(chat_id, title=title.strip()[:80] or "Untitled chat")

    def delete_chat(self, chat_id: str) -> bool:
        return self._db.delete_chat(chat_id)

    def update_chat_options(self, chat_id: str, fields: dict[str, Any]) -> dict[str, Any] | None:
        return self._db.update_chat(chat_id, **(fields or {}))

    # --- Native pickers ---
    def pick_files(self) -> list[dict[str, Any]]:
        if not self._window:
            return []
        result = self._window.create_file_dialog(
            webview.OPEN_DIALOG,
            allow_multiple=True,
        )
        if not result:
            return []
        out: list[dict[str, Any]] = []
        for raw_path in result:
            p = Path(raw_path)
            if not p.is_file():
                continue
            size = p.stat().st_size
            ext = p.suffix.lower()
            is_text = ext not in BINARY_EXTS and size <= MAX_INLINE_BYTES
            content = ""
            if is_text:
                try:
                    content = p.read_text(encoding="utf-8", errors="replace")
                except Exception:
                    is_text = False
            out.append(
                {
                    "name": p.name,
                    "path": str(p),
                    "size": size,
                    "is_text": is_text,
                    "content": content,
                }
            )
        return out

    def pick_folder(self) -> str:
        if not self._window:
            return ""
        result = self._window.create_file_dialog(webview.FOLDER_DIALOG)
        if result and len(result) > 0:
            return str(result[0])
        return ""

    # --- Streaming messaging ---
    def _compose_prompt(
        self,
        user_text: str,
        attachments: list[dict[str, Any]],
        system_prompt: str,
        is_first_turn: bool,
    ) -> str:
        parts: list[str] = []
        if is_first_turn and system_prompt.strip():
            parts.append(f"<instructions>\n{system_prompt.strip()}\n</instructions>")
        if attachments:
            att_lines: list[str] = []
            for a in attachments:
                name = a.get("name") or "file"
                path = a.get("path") or ""
                if a.get("is_text") and a.get("content"):
                    att_lines.append(f'<attachment name="{name}">\n{a["content"]}\n</attachment>')
                else:
                    att_lines.append(f'<attachment name="{name}" path="{path}" />')
            parts.append("\n\n".join(att_lines))
        if user_text.strip():
            parts.append(user_text.strip())
        return "\n\n".join(parts)

    def send_message(self, payload: dict[str, Any]) -> dict[str, Any]:
        with self._streaming_lock:
            if self._is_streaming:
                return {"error": "A response is already streaming."}
            self._is_streaming = True

        try:
            content = str(payload.get("content") or "")
            attachments = payload.get("attachments") or []
            model = str(payload.get("model") or self._db.get_settings().get("default_model") or "")
            effort = str(payload.get("effort") or self._db.get_settings().get("default_effort") or "medium")
            mode = str(payload.get("mode") or self._db.get_settings().get("default_mode") or "plan")
            chat_id = payload.get("chat_id")

            chat = self._db.get_chat(chat_id) if chat_id else None
            is_first_turn = chat is None or not chat.get("agy_conversation_id")
            if chat is None:
                title_src = content.strip() or (attachments[0]["name"] if attachments else "New chat")
                title = " ".join(title_src.split())[:52]
                chat = self._db.create_chat(title=title, model=model, effort=effort, mode=mode)
            else:
                chat = self._db.update_chat(chat["id"], model=model, effort=effort, mode=mode) or chat

            stored_attachments = [
                {
                    "name": a.get("name", "file"),
                    "path": a.get("path", ""),
                    "size": a.get("size", 0),
                }
                for a in attachments
            ]
            user_msg = self._db.add_message(
                chat["id"],
                "user",
                content or "(attached files)",
                attachments=stored_attachments,
            )

            full_prompt = self._compose_prompt(
                content,
                attachments,
                chat.get("system_prompt") or "",
                is_first_turn,
            )
            assistant_msg_id = uuid.uuid4().hex
            model_label = next(
                (m["name"] for m in self._models_cache if m["id"] == model),
                model or "Aphelion",
            )
            cwd = self._db.get_settings().get("workspace_dir") or ""
            conv_id = chat.get("agy_conversation_id")
            self._update_rpc("Thinking...", f"{model_label} · {self._mode_label(mode)}")

            def _worker() -> None:
                activities: list[dict[str, str]] = []
                try:
                    def _on_delta(text_chunk: str) -> None:
                        self._emit({"type": "delta", "msg_id": assistant_msg_id, "text": text_chunk})

                    def _on_activity(key: str, label: str, state: str) -> None:
                        entry = {"key": key, "label": label, "state": state}
                        for i, existing in enumerate(activities):
                            if existing["key"] == key:
                                activities[i] = entry
                                break
                        else:
                            activities.append(entry)
                        self._emit({"type": "activity", "msg_id": assistant_msg_id, **entry})

                    result = self._bridge.stream_turn(
                        prompt=full_prompt,
                        agy_conversation_id=conv_id,
                        model=model,
                        effort=effort,
                        mode=mode,
                        cwd=cwd,
                        on_delta=_on_delta,
                        on_activity=_on_activity,
                    )

                    new_conv_id = result.get("conversation_id")
                    if new_conv_id and new_conv_id != conv_id:
                        self._db.update_chat(chat["id"], agy_conversation_id=new_conv_id)

                    meta: dict[str, Any] = {
                        "model": model,
                        "model_label": model_label,
                        "status": result.get("status", "SUCCESS"),
                        "duration_seconds": result.get("duration_seconds", 0),
                        "usage": result.get("usage", {}),
                    }
                    if result.get("error"):
                        meta["error"] = result["error"]

                    if self._db.get_chat(chat["id"]):
                        saved_msg = self._db.add_message(
                            chat["id"],
                            "assistant",
                            result.get("response") or "",
                            activities=activities,
                            meta=meta,
                            msg_id=assistant_msg_id,
                        )
                    else:
                        saved_msg = {
                            "id": assistant_msg_id,
                            "chat_id": chat["id"],
                            "role": "assistant",
                            "content": result.get("response") or "",
                            "activities": activities,
                            "meta": meta,
                        }
                    self._emit(
                        {
                            "type": "done",
                            "msg_id": assistant_msg_id,
                            "agy_conversation_id": new_conv_id,
                            "message": saved_msg,
                        }
                    )
                except Exception as exc:
                    err_meta = {"model": model, "model_label": model_label, "status": "ERROR", "error": str(exc)}
                    if self._db.get_chat(chat["id"]):
                        saved_msg = self._db.add_message(
                            chat["id"],
                            "assistant",
                            "",
                            activities=activities,
                            meta=err_meta,
                            msg_id=assistant_msg_id,
                        )
                    else:
                        saved_msg = {
                            "id": assistant_msg_id,
                            "chat_id": chat["id"],
                            "role": "assistant",
                            "content": "",
                            "activities": activities,
                            "meta": err_meta,
                        }
                    self._emit({"type": "done", "msg_id": assistant_msg_id, "message": saved_msg})
                finally:
                    with self._streaming_lock:
                        self._is_streaming = False
                    s_after = self._db.get_settings()
                    share_t = s_after.get("discord_share_title", "false") == "true"
                    latest_chat = self._db.get_chat(chat["id"])
                    if latest_chat:
                        det = latest_chat["title"] if share_t else "In a chat"
                        self._update_rpc(det, self._mode_label(latest_chat.get("mode") or mode))
                    else:
                        self._update_rpc("Ready to build", self._mode_label(s_after.get("default_mode", "plan")))

            threading.Thread(target=_worker, daemon=True).start()
            return {
                "chat": chat,
                "user_message": user_msg,
                "assistant_msg_id": assistant_msg_id,
            }
        except Exception as exc:
            with self._streaming_lock:
                self._is_streaming = False
            return {"error": str(exc)}

    def stop_stream(self) -> bool:
        self._bridge.stop_session()
        return True

"""Local SQLite persistence for Aphelion (%LOCALAPPDATA%/AphelionApp/aphelion.db)."""

from __future__ import annotations

import json
import os
import sqlite3
import threading
import time
import uuid
from pathlib import Path
from typing import Any


def get_data_dir() -> Path:
    base = Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local")
    d = base / "AphelionApp"
    d.mkdir(parents=True, exist_ok=True)
    return d


DEFAULT_PROMPTS = [
    {
        "id": "prompt-default",
        "name": "Default assistant",
        "content": "",
        "is_builtin": 1,
    },
    {
        "id": "prompt-coder",
        "name": "Concise coder",
        "content": (
            "Respond concisely with accurate, production-ready code. "
            "Lead with the answer or minimal diff, skip filler, and briefly note caveats only when essential."
        ),
        "is_builtin": 1,
    },
    {
        "id": "prompt-reviewer",
        "name": "Code reviewer",
        "content": (
            "Review provided code for bugs, security risks, edge cases, and maintainability. "
            "Rank issues by severity and show targeted fixes."
        ),
        "is_builtin": 1,
    },
    {
        "id": "prompt-tutor",
        "name": "Clear tutor",
        "content": (
            "Explain concepts step by step with concrete examples and short analogies. "
            "Check assumptions, avoid unnecessary jargon, and end with a quick mental model summary."
        ),
        "is_builtin": 1,
    },
]

DEFAULT_SETTINGS = {
    "default_provider": "agy",
    "default_model": "gemini-4-hydrogen-medium",
    "default_effort": "medium",
    "default_mode": "plan",
    "default_prompt_id": "prompt-default",
    "workspace_dir": "",
    "send_on_enter": "true",
    "show_usage_stats": "true",
    "discord_rpc_enabled": "true",
    "discord_client_id": "",
    "discord_share_title": "false",
}


class AphelionDB:
    def __init__(self, db_path: Path | None = None) -> None:
        self.path = db_path or (get_data_dir() / "aphelion.db")
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(str(self.path), check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._conn.execute("PRAGMA journal_mode=WAL;")
        self._conn.execute("PRAGMA foreign_keys=ON;")
        self._init_schema()

    def _init_schema(self) -> None:
        with self._lock, self._conn:
            self._conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS chats (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    agy_conversation_id TEXT,
                    provider TEXT DEFAULT 'agy',
                    model TEXT,
                    effort TEXT,
                    mode TEXT,
                    prompt_id TEXT,
                    system_prompt TEXT DEFAULT '',
                    created_at REAL NOT NULL,
                    updated_at REAL NOT NULL,
                    pinned INTEGER DEFAULT 0
                );

                CREATE TABLE IF NOT EXISTS messages (
                    id TEXT PRIMARY KEY,
                    chat_id TEXT NOT NULL,
                    role TEXT NOT NULL,
                    content TEXT NOT NULL,
                    attachments_json TEXT DEFAULT '[]',
                    activities_json TEXT DEFAULT '[]',
                    meta_json TEXT DEFAULT '{}',
                    created_at REAL NOT NULL,
                    FOREIGN KEY (chat_id) REFERENCES chats(id) ON DELETE CASCADE
                );

                CREATE INDEX IF NOT EXISTS idx_messages_chat_time
                    ON messages(chat_id, created_at);

                CREATE TABLE IF NOT EXISTS system_prompts (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    content TEXT NOT NULL,
                    is_builtin INTEGER DEFAULT 0,
                    created_at REAL NOT NULL,
                    updated_at REAL NOT NULL
                );

                CREATE TABLE IF NOT EXISTS settings (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                );
                """
            )
            now = time.time()
            for p in DEFAULT_PROMPTS:
                self._conn.execute(
                    """
                    INSERT OR IGNORE INTO system_prompts (id, name, content, is_builtin, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (p["id"], p["name"], p["content"], p["is_builtin"], now, now),
                )
            for k, v in DEFAULT_SETTINGS.items():
                self._conn.execute(
                    "INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)",
                    (k, v),
                )
            # Safe schema migration for existing Aphelion v1.x DBs
            cols = {r["name"] for r in self._conn.execute("PRAGMA table_info(chats)").fetchall()}
            if "provider" not in cols:
                self._conn.execute("ALTER TABLE chats ADD COLUMN provider TEXT DEFAULT 'agy'")

    # --- Settings ---
    def get_settings(self) -> dict[str, str]:
        with self._lock:
            rows = self._conn.execute("SELECT key, value FROM settings").fetchall()
            out = dict(DEFAULT_SETTINGS)
            for r in rows:
                out[r["key"]] = r["value"]
            return out

    def update_settings(self, updates: dict[str, Any]) -> dict[str, str]:
        with self._lock, self._conn:
            for k, v in updates.items():
                if v is None:
                    continue
                self._conn.execute(
                    "INSERT INTO settings (key, value) VALUES (?, ?) "
                    "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                    (str(k), str(v)),
                )
        return self.get_settings()

    # --- System prompts ---
    def list_prompts(self) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM system_prompts ORDER BY is_builtin DESC, updated_at DESC"
            ).fetchall()
            return [dict(r) for r in rows]

    def save_prompt(self, name: str, content: str, prompt_id: str | None = None) -> dict[str, Any]:
        now = time.time()
        pid = prompt_id or f"prompt-{uuid.uuid4().hex[:10]}"
        with self._lock, self._conn:
            existing = self._conn.execute(
                "SELECT id, is_builtin FROM system_prompts WHERE id=?", (pid,)
            ).fetchone()
            if existing:
                self._conn.execute(
                    "UPDATE system_prompts SET name=?, content=?, updated_at=? WHERE id=?",
                    (name.strip() or "Untitled prompt", content, now, pid),
                )
            else:
                self._conn.execute(
                    """
                    INSERT INTO system_prompts (id, name, content, is_builtin, created_at, updated_at)
                    VALUES (?, ?, ?, 0, ?, ?)
                    """,
                    (pid, name.strip() or "Untitled prompt", content, now, now),
                )
            row = self._conn.execute("SELECT * FROM system_prompts WHERE id=?", (pid,)).fetchone()
            return dict(row)

    def delete_prompt(self, prompt_id: str) -> bool:
        with self._lock, self._conn:
            cur = self._conn.execute(
                "DELETE FROM system_prompts WHERE id=? AND is_builtin=0", (prompt_id,)
            )
            return cur.rowcount > 0

    def get_prompt_content(self, prompt_id: str | None) -> str:
        if not prompt_id:
            return ""
        with self._lock:
            row = self._conn.execute(
                "SELECT content FROM system_prompts WHERE id=?", (prompt_id,)
            ).fetchone()
            return row["content"] if row else ""

    # --- Chats ---
    def list_chats(self, query: str = "") -> list[dict[str, Any]]:
        q = (query or "").strip()
        with self._lock:
            if q:
                like = f"%{q}%"
                rows = self._conn.execute(
                    """
                    SELECT DISTINCT c.* FROM chats c
                    LEFT JOIN messages m ON m.chat_id = c.id
                    WHERE c.title LIKE ? OR m.content LIKE ?
                    ORDER BY c.pinned DESC, c.updated_at DESC
                    """,
                    (like, like),
                ).fetchall()
            else:
                rows = self._conn.execute(
                    "SELECT * FROM chats ORDER BY pinned DESC, updated_at DESC"
                ).fetchall()
            return [dict(r) for r in rows]

    def get_chat(self, chat_id: str) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute("SELECT * FROM chats WHERE id=?", (chat_id,)).fetchone()
            return dict(row) if row else None

    def create_chat(
        self,
        title: str = "New chat",
        provider: str | None = None,
        model: str | None = None,
        effort: str | None = None,
        mode: str | None = None,
        prompt_id: str | None = None,
        system_prompt: str | None = None,
    ) -> dict[str, Any]:
        settings = self.get_settings()
        now = time.time()
        cid = uuid.uuid4().hex
        pid = prompt_id if prompt_id is not None else settings.get("default_prompt_id", "prompt-default")
        sp = system_prompt if system_prompt is not None else self.get_prompt_content(pid)
        with self._lock, self._conn:
            self._conn.execute(
                """
                INSERT INTO chats (id, title, agy_conversation_id, provider, model, effort, mode, prompt_id, system_prompt, created_at, updated_at, pinned)
                VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, 0)
                """,
                (
                    cid,
                    title.strip() or "New chat",
                    provider or settings.get("default_provider", "agy"),
                    model or settings.get("default_model", "gemini-4-hydrogen-medium"),
                    effort or settings.get("default_effort", "medium"),
                    mode or settings.get("default_mode", "plan"),
                    pid,
                    sp,
                    now,
                    now,
                ),
            )
            row = self._conn.execute("SELECT * FROM chats WHERE id=?", (cid,)).fetchone()
            return dict(row)

    def update_chat(self, chat_id: str, **fields: Any) -> dict[str, Any] | None:
        allowed = {
            "title",
            "agy_conversation_id",
            "provider",
            "model",
            "effort",
            "mode",
            "prompt_id",
            "system_prompt",
            "pinned",
        }
        updates = {k: v for k, v in fields.items() if k in allowed}
        if not updates:
            return self.get_chat(chat_id)
        updates["updated_at"] = time.time()
        cols = ", ".join(f"{k}=?" for k in updates)
        vals = list(updates.values()) + [chat_id]
        with self._lock, self._conn:
            self._conn.execute(f"UPDATE chats SET {cols} WHERE id=?", vals)
            row = self._conn.execute("SELECT * FROM chats WHERE id=?", (chat_id,)).fetchone()
            return dict(row) if row else None

    def delete_chat(self, chat_id: str) -> bool:
        with self._lock, self._conn:
            cur = self._conn.execute("DELETE FROM chats WHERE id=?", (chat_id,))
            return cur.rowcount > 0

    def delete_messages_from(self, chat_id: str, msg_id: str, inclusive: bool = True) -> int:
        with self._lock, self._conn:
            row = self._conn.execute(
                "SELECT rowid FROM messages WHERE chat_id=? AND id=?", (chat_id, msg_id)
            ).fetchone()
            if not row:
                return 0
            op = ">=" if inclusive else ">"
            cur = self._conn.execute(
                f"DELETE FROM messages WHERE chat_id=? AND rowid {op} ?",
                (chat_id, row["rowid"]),
            )
            return cur.rowcount

    # --- Messages ---
    def list_messages(self, chat_id: str) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM messages WHERE chat_id=? ORDER BY created_at ASC, rowid ASC",
                (chat_id,),
            ).fetchall()
            out: list[dict[str, Any]] = []
            for r in rows:
                item = dict(r)
                item["attachments"] = json.loads(item.pop("attachments_json") or "[]")
                item["activities"] = json.loads(item.pop("activities_json") or "[]")
                item["meta"] = json.loads(item.pop("meta_json") or "{}")
                out.append(item)
            return out

    def add_message(
        self,
        chat_id: str,
        role: str,
        content: str,
        attachments: list[dict[str, Any]] | None = None,
        activities: list[dict[str, Any]] | None = None,
        meta: dict[str, Any] | None = None,
        msg_id: str | None = None,
    ) -> dict[str, Any]:
        mid = msg_id or uuid.uuid4().hex
        now = time.time()
        with self._lock, self._conn:
            self._conn.execute(
                """
                INSERT INTO messages (id, chat_id, role, content, attachments_json, activities_json, meta_json, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    mid,
                    chat_id,
                    role,
                    content,
                    json.dumps(attachments or [], ensure_ascii=False),
                    json.dumps(activities or [], ensure_ascii=False),
                    json.dumps(meta or {}, ensure_ascii=False),
                    now,
                ),
            )
            self._conn.execute("UPDATE chats SET updated_at=? WHERE id=?", (now, chat_id))
            return {
                "id": mid,
                "chat_id": chat_id,
                "role": role,
                "content": content,
                "attachments": attachments or [],
                "activities": activities or [],
                "meta": meta or {},
                "created_at": now,
            }

    def close(self) -> None:
        with self._lock:
            self._conn.close()

"""Multi-provider CLI adapters for OpenAI Codex and Claude Code (official CLIs only)."""

from __future__ import annotations

import json
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import Any, Callable

from backend.agy_bridge import find_cli

CREATE_NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0


class ExternalProviderRunner:
    """Runs one-shot streaming turns against official `codex` or `claude` CLI binaries."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._proc: subprocess.Popen[str] | None = None
        self._cancelled = False

    def stop(self) -> None:
        with self._lock:
            self._cancelled = True
            proc = self._proc
            self._proc = None
        if proc and proc.poll() is None:
            try:
                if sys.platform == "win32":
                    subprocess.run(
                        ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                        stdin=subprocess.DEVNULL,
                        capture_output=True,
                        creationflags=CREATE_NO_WINDOW,
                    )
                else:
                    proc.terminate()
            except Exception:
                try:
                    proc.kill()
                except Exception:
                    pass

    def stream_codex(
        self,
        prompt: str,
        session_id: str | None,
        model: str,
        mode: str,
        cwd: str,
        on_delta: Callable[[str], None],
        on_activity: Callable[[str, str, str], None],
    ) -> dict[str, Any]:
        exe = find_cli("codex")
        if not exe:
            return {"status": "ERROR", "response": "", "error": "Codex CLI is not installed.", "conversation_id": session_id, "duration_seconds": 0, "usage": {}}

        sandbox = "workspace-write" if mode in ("accept-edits", "auto") else "read-only"
        work_dir = cwd if cwd and Path(cwd).is_dir() else str(Path.home())

        if session_id:
            args = [exe, "exec", "resume", session_id, "--json", "--skip-git-repo-check"]
            if model and model != "default":
                args += ["--model", model]
            args.append("-")
        else:
            args = [exe, "exec", "--json", "--skip-git-repo-check", "-s", sandbox, "-C", work_dir]
            if model and model != "default":
                args += ["--model", model]
            args.append("-")

        return self._run_jsonl(
            args=args,
            stdin_text=prompt,
            cwd=work_dir,
            session_id=session_id,
            provider="codex",
            on_delta=on_delta,
            on_activity=on_activity,
        )

    def stream_claude(
        self,
        prompt: str,
        session_id: str | None,
        model: str,
        mode: str,
        cwd: str,
        on_delta: Callable[[str], None],
        on_activity: Callable[[str, str, str], None],
    ) -> dict[str, Any]:
        exe = find_cli("claude")
        if not exe:
            return {"status": "ERROR", "response": "", "error": "Claude Code CLI is not installed.", "conversation_id": session_id, "duration_seconds": 0, "usage": {}}

        perm = "acceptEdits" if mode in ("accept-edits", "auto") else "plan"
        work_dir = cwd if cwd and Path(cwd).is_dir() else str(Path.home())

        args = [
            exe,
            "-p",
            "--output-format",
            "stream-json",
            "--verbose",
            "--include-partial-messages",
            "--permission-mode",
            perm,
        ]
        if model and model != "default":
            args += ["--model", model]
        if session_id:
            args += ["--resume", session_id]

        return self._run_jsonl(
            args=args,
            stdin_text=prompt,
            cwd=work_dir,
            session_id=session_id,
            provider="claude",
            on_delta=on_delta,
            on_activity=on_activity,
        )

    def _run_jsonl(
        self,
        args: list[str],
        stdin_text: str,
        cwd: str,
        session_id: str | None,
        provider: str,
        on_delta: Callable[[str], None],
        on_activity: Callable[[str, str, str], None],
    ) -> dict[str, Any]:
        t0 = time.time()
        with self._lock:
            self._cancelled = False

        stderr_lines: list[str] = []
        try:
            proc = subprocess.Popen(
                args,
                cwd=cwd,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                encoding="utf-8",
                errors="replace",
                bufsize=1,
                creationflags=CREATE_NO_WINDOW,
            )
        except Exception as exc:
            return {"status": "ERROR", "response": "", "error": str(exc), "conversation_id": session_id, "duration_seconds": 0, "usage": {}}

        with self._lock:
            self._proc = proc

        def _drain_stderr() -> None:
            if not proc.stderr:
                return
            try:
                for ln in proc.stderr:
                    s = ln.strip()
                    if s:
                        stderr_lines.append(s)
                        if len(stderr_lines) > 25:
                            stderr_lines.pop(0)
            except Exception:
                pass

        threading.Thread(target=_drain_stderr, daemon=True).start()

        try:
            assert proc.stdin is not None
            proc.stdin.write(stdin_text)
            proc.stdin.close()
        except Exception:
            pass

        conv_id = session_id
        chunks: list[str] = []
        usage: dict[str, Any] = {}
        err_msg = ""
        is_error = False
        saw_stream_delta = False

        assert proc.stdout is not None
        for raw in proc.stdout:
            with self._lock:
                if self._cancelled:
                    break
            line = raw.strip()
            if not line:
                continue
            try:
                ev = json.loads(line)
            except json.JSONDecodeError:
                continue

            if provider == "codex":
                etype = ev.get("type")
                if etype == "thread.started":
                    conv_id = ev.get("thread_id") or conv_id
                elif etype in ("item.started", "item.completed"):
                    item = ev.get("item") or {}
                    itype = item.get("type") or ""
                    iid = item.get("id") or itype
                    state = "ACTIVE" if etype == "item.started" else "DONE"
                    if itype == "agent_message" and etype == "item.completed":
                        text = item.get("text") or ""
                        if text:
                            if chunks:
                                text = "\n\n" + text
                            chunks.append(text)
                            on_delta(text)
                    elif itype == "command_execution":
                        cmd = (item.get("command") or "command")[:42]
                        on_activity(iid, f"Ran: {cmd}", state)
                    elif itype == "file_change":
                        on_activity(iid, "Edited files", state)
                    elif itype == "reasoning":
                        on_activity(iid, "Thinking", state)
                elif etype == "turn.completed":
                    u = ev.get("usage") or {}
                    inp = int(u.get("input_tokens") or 0)
                    out = int(u.get("output_tokens") or 0)
                    usage = {"input_tokens": inp, "output_tokens": out, "total_tokens": inp + out}
                elif etype == "error":
                    err_msg = str(ev.get("message") or "Codex error")
                    is_error = True
            else:
                # Claude Code stream-json
                etype = ev.get("type")
                if etype == "system" and ev.get("session_id"):
                    conv_id = ev["session_id"]
                elif etype == "stream_event":
                    se = ev.get("event") or {}
                    if se.get("type") == "content_block_delta":
                        delta = se.get("delta") or {}
                        if delta.get("type") == "text_delta" and delta.get("text"):
                            saw_stream_delta = True
                            chunks.append(delta["text"])
                            on_delta(delta["text"])
                elif etype == "assistant":
                    msg = ev.get("message") or {}
                    if ev.get("is_api_error_message"):
                        is_error = True
                    content = msg.get("content") or []
                    for i, blk in enumerate(content):
                        if blk.get("type") == "text" and blk.get("text") and not saw_stream_delta:
                            chunks.append(blk["text"])
                            on_delta(blk["text"])
                        elif blk.get("type") == "tool_use":
                            on_activity(blk.get("id") or f"tool-{i}", f"Tool: {blk.get('name', 'tool')}", "DONE")
                elif etype == "result":
                    if ev.get("session_id"):
                        conv_id = ev["session_id"]
                    if ev.get("is_error"):
                        is_error = True
                        err_msg = str(ev.get("result") or "Claude Code returned an error.")
                    elif not chunks and ev.get("result"):
                        txt = str(ev["result"])
                        chunks.append(txt)
                        on_delta(txt)
                    u = ev.get("usage") or {}
                    inp = int(u.get("input_tokens") or 0)
                    out = int(u.get("output_tokens") or 0)
                    if inp or out:
                        usage = {"input_tokens": inp, "output_tokens": out, "total_tokens": inp + out}

        proc.wait()
        with self._lock:
            cancelled = self._cancelled
            if self._proc is proc:
                self._proc = None

        elapsed = round(time.time() - t0, 2)
        full_text = "".join(chunks)
        if cancelled:
            return {"status": "CANCELLED", "response": full_text, "error": "", "conversation_id": conv_id, "duration_seconds": elapsed, "usage": usage}
        if is_error:
            return {"status": "ERROR", "response": "" if err_msg and err_msg in full_text else full_text, "error": err_msg or "Provider returned an error.", "conversation_id": conv_id, "duration_seconds": elapsed, "usage": usage}
        if proc.returncode != 0 and not full_text:
            err = stderr_lines[-1] if stderr_lines else f"{provider} exited with code {proc.returncode}"
            return {"status": "ERROR", "response": "", "error": err, "conversation_id": conv_id, "duration_seconds": elapsed, "usage": usage}
        return {"status": "SUCCESS", "response": full_text, "error": "", "conversation_id": conv_id, "duration_seconds": elapsed, "usage": usage}


def get_provider_catalog() -> list[dict[str, Any]]:
    return [
        {
            "id": "agy",
            "name": "Google",
            "cli": "agy",
            "installed": bool(find_cli("agy")),
            "models": [],  # populated dynamically from `agy models`
        },
        {
            "id": "codex",
            "name": "Codex",
            "cli": "codex",
            "installed": bool(find_cli("codex")),
            "models": [
                {"id": "default", "name": "Codex Default"},
                {"id": "gpt-5.4-codex", "name": "GPT-5.4 Codex"},
                {"id": "gpt-5.3-codex", "name": "GPT-5.3 Codex"},
                {"id": "gpt-5.1-codex-mini", "name": "Codex Mini"},
            ],
        },
        {
            "id": "claude",
            "name": "Claude",
            "cli": "claude",
            "installed": bool(find_cli("claude")),
            "models": [
                {"id": "default", "name": "Claude Default"},
                {"id": "sonnet", "name": "Claude Sonnet"},
                {"id": "opus", "name": "Claude Opus"},
                {"id": "haiku", "name": "Claude Haiku"},
            ],
        },
    ]

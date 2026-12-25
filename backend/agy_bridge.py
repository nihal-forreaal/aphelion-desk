"""Official `agy` CLI bridge (T3 Code pattern: documented CLI only, no credential file access)."""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import threading
from pathlib import Path
from typing import Any, Callable

CREATE_NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0


def find_cli(name: str) -> str | None:
    found = shutil.which(name)
    if found:
        return found
    if sys.platform == "win32":
        local = Path(os.environ.get("LOCALAPPDATA") or "")
        profile = Path.home()
        candidates = {
            "agy": [local / "agy" / "bin" / "agy.exe"],
            "claude": [profile / ".local" / "bin" / "claude.exe"],
            "codex": [local / "Programs" / "OpenAI" / "Codex" / "bin" / "codex.exe"],
        }.get(name, [])
        for c in candidates:
            if c.is_file():
                return str(c)
    return None


def detect_clis() -> list[dict[str, Any]]:
    specs = [
        ("agy", "Google Antigravity CLI (agy)"),
        ("claude", "Claude Code CLI (claude)"),
        ("codex", "OpenAI Codex CLI (codex)"),
    ]
    out: list[dict[str, Any]] = []
    for key, label in specs:
        path = find_cli(key)
        out.append({"id": key, "name": label, "found": bool(path), "path": path or ""})
    return out


class AgyBridge:
    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._proc: subprocess.Popen[str] | None = None
        self._proc_key: tuple[str, str, str, str, str] | None = None
        self._active_cancel = False

    def cli_path(self) -> str | None:
        return find_cli("agy")

    def _run(self, args: list[str], timeout: int = 20) -> tuple[int, str, str]:
        exe = self.cli_path()
        if not exe:
            return (127, "", "agy CLI not found")
        try:
            res = subprocess.run(
                [exe, *args],
                stdin=subprocess.DEVNULL,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=timeout,
                creationflags=CREATE_NO_WINDOW,
            )
            return (res.returncode, res.stdout or "", res.stderr or "")
        except subprocess.TimeoutExpired:
            return (124, "", "Command timed out")
        except Exception as exc:
            return (1, "", str(exc))

    def get_auth_status(self) -> dict[str, Any]:
        exe = self.cli_path()
        if not exe:
            return {
                "cli_found": False,
                "signed_in": False,
                "email": "",
                "method": "",
                "detail": "Antigravity CLI (agy) was not found on PATH.",
            }
        code, stdout, stderr = self._run(["login", "--status"], timeout=15)
        raw = (stdout + "\n" + stderr).strip()
        signed_in = code == 0
        email = ""
        method = ""
        m = re.search(r"Signed in as\s+([^\s(]+)(?:\s*\(([^)]+)\))?", raw, re.I)
        if m:
            email = m.group(1).strip()
            method = (m.group(2) or "Google OAuth").strip()
            signed_in = True
        return {
            "cli_found": True,
            "signed_in": signed_in,
            "email": email,
            "method": method or ("Google OAuth" if signed_in else ""),
            "detail": raw,
        }

    def login_interactive(self) -> dict[str, Any]:
        """Run official `agy login` so Google OAuth opens in the user's browser."""
        exe = self.cli_path()
        if not exe:
            return self.get_auth_status()
        try:
            subprocess.run(
                [exe, "login"],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=180,
                creationflags=CREATE_NO_WINDOW,
            )
        except Exception:
            pass
        return self.get_auth_status()

    def logout(self) -> dict[str, Any]:
        self.stop_session()
        self._run(["logout"], timeout=15)
        return self.get_auth_status()

    def list_models(self) -> list[dict[str, str]]:
        code, stdout, _ = self._run(["models"], timeout=25)
        if code != 0 and not stdout.strip():
            return []
        models: list[dict[str, str]] = []
        for line in stdout.splitlines():
            line = line.strip()
            if not line or "\t" not in line:
                continue
            mid, name = line.split("\t", 1)
            mid, name = mid.strip(), name.strip()
            if mid and name:
                models.append({"id": mid, "name": name})
        return models

    def get_usage(self) -> list[dict[str, Any]]:
        code, stdout, _ = self._run(["usage"], timeout=20)
        if code != 0 and not stdout.strip():
            return []
        items: list[dict[str, Any]] = []
        for line in stdout.splitlines():
            parts = [p.strip() for p in line.split("\t")]
            if len(parts) < 3:
                continue
            pct_match = re.search(r"(\d+)", parts[2])
            pct = int(pct_match.group(1)) if pct_match else 0
            items.append(
                {
                    "group": parts[0],
                    "window": parts[1],
                    "percent": pct,
                    "reset": parts[3] if len(parts) > 3 else "",
                }
            )
        return items

    def stop_session(self) -> None:
        with self._lock:
            self._active_cancel = True
            proc = self._proc
            self._proc = None
            self._proc_key = None
        if proc and proc.poll() is None:
            try:
                proc.terminate()
                proc.wait(timeout=3)
            except Exception:
                try:
                    proc.kill()
                except Exception:
                    pass

    def _ensure_process(
        self,
        agy_conversation_id: str | None,
        model: str,
        effort: str,
        mode: str,
        cwd: str,
    ) -> subprocess.Popen[str]:
        key = (agy_conversation_id or "", model or "", effort or "", mode or "", cwd or "")
        with self._lock:
            # Reuse warmed process if same conversation & settings
            if self._proc and self._proc.poll() is None:
                if self._proc_key == key:
                    return self._proc
                # Different chat or options — recycle cleanly
                old = self._proc
                self._proc = None
                self._proc_key = None
                try:
                    old.terminate()
                    old.wait(timeout=2)
                except Exception:
                    try:
                        old.kill()
                    except Exception:
                        pass

            exe = self.cli_path()
            if not exe:
                raise RuntimeError("agy CLI is not installed.")

            args = [
                exe,
                "--input-format",
                "stream-json",
                "--output-format",
                "stream-json",
                "--disable-slash-commands",
            ]
            if model:
                args += ["--model", model]
            has_effort_suffix = bool(re.search(r"-(none|low|medium|high|xhigh|max)$", model or ""))
            if effort and not has_effort_suffix:
                args += ["--effort", effort]
            if mode in ("plan", "accept-edits", "auto"):
                args += ["--mode", mode]
            if agy_conversation_id:
                args += ["--conversation", agy_conversation_id]

            work_dir = cwd if cwd and Path(cwd).is_dir() else str(Path.home())
            if cwd and Path(cwd).is_dir():
                args += ["--add-dir", cwd]

            proc = subprocess.Popen(
                args,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                encoding="utf-8",
                errors="replace",
                bufsize=1,
                cwd=work_dir,
                creationflags=CREATE_NO_WINDOW,
            )
            self._proc = proc
            self._proc_key = key
            self._active_cancel = False
            return proc

    def stream_turn(
        self,
        prompt: str,
        agy_conversation_id: str | None,
        model: str,
        effort: str,
        mode: str,
        cwd: str,
        on_delta: Callable[[str], None],
        on_activity: Callable[[str, str, str], None],
    ) -> dict[str, Any]:
        """Send one user turn over persistent stream-json stdin and collect the streamed response."""
        with self._lock:
            self._active_cancel = False

        stderr_lines: list[str] = []
        proc = self._ensure_process(agy_conversation_id, model, effort, mode, cwd)

        def _drain_stderr(p: subprocess.Popen[str]) -> None:
            if not p.stderr:
                return
            try:
                for line in p.stderr:
                    s = line.strip()
                    if s:
                        stderr_lines.append(s)
                        if len(stderr_lines) > 30:
                            stderr_lines.pop(0)
            except Exception:
                pass

        t_err = threading.Thread(target=_drain_stderr, args=(proc,), daemon=True)
        t_err.start()

        payload = json.dumps({"event": "user", "message": {"content": prompt}}, ensure_ascii=False)
        try:
            assert proc.stdin is not None
            proc.stdin.write(payload + "\n")
            proc.stdin.flush()
        except Exception as exc:
            self.stop_session()
            return {
                "status": "ERROR",
                "response": "",
                "error": f"Failed to send message to agy: {exc}",
                "conversation_id": agy_conversation_id,
                "duration_seconds": 0,
                "usage": {},
            }

        collected: list[str] = []
        conv_id = agy_conversation_id
        result_obj: dict[str, Any] | None = None

        assert proc.stdout is not None
        for raw_line in proc.stdout:
            if self._active_cancel:
                break
            line = raw_line.strip()
            if not line:
                continue
            try:
                ev = json.loads(line)
            except json.JSONDecodeError:
                continue

            etype = ev.get("event")
            if etype == "init":
                cid = ev.get("conversation_id")
                if cid:
                    conv_id = cid
                    with self._lock:
                        if self._proc is proc:
                            self._proc_key = (conv_id, model or "", effort or "", mode or "", cwd or "")
            elif etype == "step_update":
                su = ev.get("step_update") or {}
                cid = su.get("conversation_id")
                if cid:
                    conv_id = cid
                step_type = su.get("step_type") or ""
                state = su.get("state") or ""
                step_idx = su.get("step_index", 0)
                delta = su.get("text_delta")
                if step_type == "agent_response" and delta:
                    collected.append(delta)
                    on_delta(delta)
                elif step_type == "tool":
                    tool_name = su.get("tool_name") or "tool"
                    on_activity(f"step-{step_idx}", f"Tool: {tool_name}", state)
                elif step_type and step_type not in ("user_input", "agent_response", "checkpoint"):
                    on_activity(f"step-{step_idx}", step_type.replace("_", " ").capitalize(), state)
            elif etype == "result":
                result_obj = ev.get("result") or {}
                if result_obj.get("conversation_id"):
                    conv_id = result_obj["conversation_id"]
                break

        with self._lock:
            was_cancelled = self._active_cancel
            if conv_id and self._proc is proc:
                self._proc_key = (conv_id, model or "", effort or "", mode or "", cwd or "")

        text = "".join(collected)
        if was_cancelled:
            return {
                "status": "CANCELLED",
                "response": text,
                "error": "",
                "conversation_id": conv_id,
                "duration_seconds": 0,
                "usage": {},
            }

        if result_obj is not None:
            final_text = text or (result_obj.get("response") or "")
            err = result_obj.get("error") or ""
            status = result_obj.get("status") or ("ERROR" if err else "SUCCESS")
            if status == "ERROR" and not err and stderr_lines:
                err = stderr_lines[-1]
            return {
                "status": status,
                "response": final_text,
                "error": err,
                "conversation_id": conv_id,
                "duration_seconds": result_obj.get("duration_seconds") or 0,
                "usage": result_obj.get("usage") or {},
            }

        # Process exited unexpectedly before emitting a result event
        self.stop_session()
        err_msg = stderr_lines[-1] if stderr_lines else "agy session ended before returning a response."
        return {
            "status": "ERROR",
            "response": text,
            "error": err_msg,
            "conversation_id": conv_id,
            "duration_seconds": 0,
            "usage": {},
        }

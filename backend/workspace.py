"""Workspace backend: safe file tree/viewer/writer, git diff & staging, integrated terminal."""

from __future__ import annotations

import os
import subprocess
import sys
import threading
from pathlib import Path
from typing import Any, Callable

CREATE_NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0
MAX_FILES = 2500
MAX_READ_BYTES = 500 * 1024

IGNORE_DIRS = {
    ".git",
    "node_modules",
    "__pycache__",
    ".venv",
    "venv",
    "dist",
    "build",
    ".next",
    "target",
    ".mypy_cache",
    ".pytest_cache",
    ".idea",
}

BINARY_EXTS = {
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".bmp",
    ".pdf", ".zip", ".7z", ".rar", ".tar", ".gz", ".exe", ".dll", ".pyd",
    ".mp3", ".wav", ".mp4", ".mov", ".mkv", ".avi", ".woff", ".woff2", ".ttf",
    ".sqlite", ".db", ".bin", ".o", ".pyc", ".so",
}


def _safe_resolve(root_str: str, rel_path: str) -> tuple[Path, Path]:
    root = Path(root_str).resolve()
    if not root.is_dir():
        raise ValueError("Project folder does not exist.")
    target = (root / rel_path).resolve()
    try:
        target.relative_to(root)
    except ValueError:
        raise ValueError("Path escapes the selected project folder.")
    return root, target


def list_files(root_str: str, query: str = "") -> list[dict[str, Any]]:
    if not root_str:
        return []
    root = Path(root_str)
    if not root.is_dir():
        return []
    q = (query or "").strip().lower()
    out: list[dict[str, Any]] = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if d not in IGNORE_DIRS and not d.startswith(".git"))
        for fname in sorted(filenames):
            full = Path(dirpath) / fname
            try:
                rel = full.relative_to(root).as_posix()
            except ValueError:
                continue
            if q and q not in rel.lower():
                continue
            try:
                size = full.stat().st_size
            except OSError:
                size = 0
            out.append({
                "path": rel,
                "name": fname,
                "size": size,
                "ext": full.suffix.lower().lstrip("."),
            })
            if len(out) >= MAX_FILES:
                return out
    return out


def read_file(root_str: str, rel_path: str) -> dict[str, Any]:
    _, target = _safe_resolve(root_str, rel_path)
    if not target.is_file():
        return {"error": "File not found."}
    size = target.stat().st_size
    ext = target.suffix.lower()
    if ext in BINARY_EXTS:
        return {"path": rel_path, "name": target.name, "size": size, "binary": True, "content": ""}
    if size > MAX_READ_BYTES:
        return {"path": rel_path, "name": target.name, "size": size, "too_large": True, "content": ""}
    content = target.read_text(encoding="utf-8", errors="replace")
    return {
        "path": rel_path,
        "name": target.name,
        "full_path": str(target),
        "size": size,
        "ext": ext.lstrip("."),
        "binary": False,
        "too_large": False,
        "content": content,
    }


def write_file(root_str: str, rel_path: str, content: str) -> dict[str, Any]:
    clean = (rel_path or "").strip().lstrip("/\\")
    if not clean:
        return {"error": "Enter a file path."}
    _, target = _safe_resolve(root_str, clean)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(content, encoding="utf-8", newline="\n")
    return {"ok": True, "path": clean.replace("\\", "/"), "size": target.stat().st_size}


def delete_file(root_str: str, rel_path: str) -> dict[str, Any]:
    clean = (rel_path or "").strip().lstrip("/\\")
    if not clean:
        return {"error": "No file specified."}
    _, target = _safe_resolve(root_str, clean)
    if not target.exists():
        return {"error": "File not found."}
    if target.is_dir():
        return {"error": "Cannot delete a directory here."}
    target.unlink()
    return {"ok": True, "path": clean.replace("\\", "/")}


def search_in_files(root_str: str, query: str, max_hits: int = 150) -> list[dict[str, Any]]:
    q = (query or "").strip()
    if not root_str or not q:
        return []
    root = Path(root_str)
    if not root.is_dir():
        return []
    ql = q.lower()
    hits: list[dict[str, Any]] = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if d not in IGNORE_DIRS and not d.startswith(".git"))
        for fname in sorted(filenames):
            full = Path(dirpath) / fname
            if full.suffix.lower() in BINARY_EXTS:
                continue
            try:
                if full.stat().st_size > MAX_READ_BYTES:
                    continue
                text = full.read_text(encoding="utf-8", errors="replace")
            except OSError:
                continue
            if ql not in text.lower():
                continue
            rel = full.relative_to(root).as_posix()
            for lineno, line in enumerate(text.splitlines(), 1):
                if ql in line.lower():
                    hits.append({
                        "path": rel,
                        "name": fname,
                        "line": lineno,
                        "preview": line.strip()[:160],
                    })
                    if len(hits) >= max_hits:
                        return hits
    return hits


def open_in_explorer(root_str: str) -> bool:
    if not root_str or not Path(root_str).exists():
        return False
    if sys.platform == "win32":
        os.startfile(root_str)  # type: ignore[attr-defined]
        return True
    return False


# --- Git helpers ---
def _git(root_str: str, args: list[str], timeout: int = 15) -> tuple[int, str, str]:
    try:
        res = subprocess.run(
            ["git", *args],
            cwd=root_str,
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
            creationflags=CREATE_NO_WINDOW,
        )
        return (res.returncode, res.stdout or "", res.stderr or "")
    except FileNotFoundError:
        return (127, "", "git is not installed.")
    except subprocess.TimeoutExpired:
        return (124, "", "git command timed out.")
    except Exception as exc:
        return (1, "", str(exc))


def git_status(root_str: str) -> dict[str, Any]:
    if not root_str or not Path(root_str).is_dir():
        return {"is_repo": False, "branch": "", "files": [], "error": "Select a project folder first."}
    code, branch_out, err = _git(root_str, ["rev-parse", "--abbrev-ref", "HEAD"])
    if code != 0:
        return {"is_repo": False, "branch": "", "files": [], "error": err.strip() or "Not a git repository."}
    _, st_out, _ = _git(root_str, ["status", "--porcelain=v1"])
    files: list[dict[str, Any]] = []
    for line in st_out.splitlines():
        if len(line) < 4:
            continue
        x, y = line[0], line[1]
        fpath = line[3:].strip()
        if " -> " in fpath:
            fpath = fpath.split(" -> ", 1)[1].strip()
        if fpath.startswith('"') and fpath.endswith('"'):
            fpath = fpath[1:-1]
        staged = x not in (" ", "?")
        status_label = "Untracked" if (x == "?" and y == "?") else (
            "Added" if x == "A" else
            "Deleted" if (x == "D" or y == "D") else
            "Renamed" if x == "R" else
            "Modified"
        )
        files.append({
            "path": fpath,
            "code": f"{x}{y}".strip() or "M",
            "status": status_label,
            "staged": staged,
        })
    return {"is_repo": True, "branch": branch_out.strip(), "files": files, "error": ""}


def git_diff(root_str: str, rel_path: str = "", staged: bool = False) -> dict[str, Any]:
    if not root_str or not Path(root_str).is_dir():
        return {"diff": "", "error": "No project folder selected."}
    if rel_path:
        # Check if untracked file — show pseudo-add diff
        _, target = _safe_resolve(root_str, rel_path)
        args = ["diff", "--no-color"]
        if staged:
            args.append("--cached")
        args += ["--", rel_path]
        _, out, err = _git(root_str, args)
        if not out and not staged and target.is_file():
            # Fallback preview for untracked text files
            info = read_file(root_str, rel_path)
            if not info.get("binary") and not info.get("too_large") and info.get("content"):
                lines = [f"+++ b/{rel_path} (new file)"] + [f"+{ln}" for ln in info["content"].splitlines()[:300]]
                return {"diff": "\n".join(lines), "error": ""}
        return {"diff": out, "error": err.strip() if not out else ""}
    args = ["diff", "--no-color"]
    if staged:
        args.append("--cached")
    _, out, err = _git(root_str, args)
    return {"diff": out, "error": err.strip() if not out else ""}


def git_action(root_str: str, action: str, rel_path: str) -> dict[str, Any]:
    if not rel_path:
        return {"error": "No file specified."}
    _safe_resolve(root_str, rel_path)
    if action == "stage":
        code, _, err = _git(root_str, ["add", "--", rel_path])
    elif action == "unstage":
        code, _, err = _git(root_str, ["restore", "--staged", "--", rel_path])
    elif action == "stage_all":
        code, _, err = _git(root_str, ["add", "-A"])
    elif action == "discard":
        # Remove untracked file or restore tracked file
        code, out, _ = _git(root_str, ["ls-files", "--error-unmatch", "--", rel_path])
        if code == 0:
            code, _, err = _git(root_str, ["restore", "--", rel_path])
        else:
            _, target = _safe_resolve(root_str, rel_path)
            if target.is_file():
                target.unlink()
            return {"ok": True}
    else:
        return {"error": f"Unknown git action: {action}"}
    if code != 0:
        return {"error": err.strip() or "git command failed."}
    return {"ok": True}


def git_commit(root_str: str, message: str) -> dict[str, Any]:
    msg = (message or "").strip()
    if not msg:
        return {"error": "Enter a commit message."}
    code, out, err = _git(root_str, ["commit", "-m", msg], timeout=25)
    if code != 0:
        return {"error": (err or out).strip() or "git commit failed."}
    return {"ok": True, "output": out.strip()}


def git_push(root_str: str) -> dict[str, Any]:
    code, out, err = _git(root_str, ["push"], timeout=45)
    if code != 0:
        return {"error": (err or out).strip() or "git push failed."}
    return {"ok": True, "output": (out or err).strip()}


def git_pull(root_str: str) -> dict[str, Any]:
    code, out, err = _git(root_str, ["pull"], timeout=45)
    if code != 0:
        return {"error": (err or out).strip() or "git pull failed."}
    return {"ok": True, "output": (out or err).strip()}


def git_log(root_str: str, limit: int = 12) -> list[dict[str, str]]:
    if not root_str or not Path(root_str).is_dir():
        return []
    code, out, _ = _git(root_str, ["log", f"-n{limit}", "--pretty=format:%h%x09%s%x09%cr%x09%an"])
    if code != 0 or not out.strip():
        return []
    items: list[dict[str, str]] = []
    for line in out.splitlines():
        parts = line.split("\t")
        if len(parts) >= 4:
            items.append({"hash": parts[0], "subject": parts[1], "when": parts[2], "author": parts[3]})
    return items


# --- Integrated streaming terminal ---
class TerminalRunner:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._proc: subprocess.Popen[str] | None = None

    def is_running(self) -> bool:
        with self._lock:
            return self._proc is not None and self._proc.poll() is None

    def stop(self) -> bool:
        with self._lock:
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
            return True
        return False

    def run(
        self,
        command: str,
        cwd: str,
        on_chunk: Callable[[str], None],
        on_done: Callable[[int], None],
    ) -> None:
        self.stop()
        work_dir = cwd if cwd and Path(cwd).is_dir() else str(Path.home())

        def _worker() -> None:
            if sys.platform == "win32":
                args = ["powershell", "-NoProfile", "-Command", command]
            else:
                args = ["/bin/sh", "-c", command]
            try:
                proc = subprocess.Popen(
                    args,
                    cwd=work_dir,
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.STDOUT,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                    bufsize=1,
                    creationflags=CREATE_NO_WINDOW,
                )
            except Exception as exc:
                on_chunk(f"Failed to start command: {exc}\n")
                on_done(1)
                return

            with self._lock:
                self._proc = proc

            try:
                assert proc.stdout is not None
                for line in proc.stdout:
                    on_chunk(line)
            except Exception:
                pass
            code = proc.wait()
            with self._lock:
                if self._proc is proc:
                    self._proc = None
            on_done(code)

        threading.Thread(target=_worker, daemon=True).start()

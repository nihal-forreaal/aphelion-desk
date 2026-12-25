# Aphelion

A fast, lightweight Windows desktop AI coding studio — calm like Codex on the surface, full multi-agent IDE power one click away. Built on Python and Edge WebView2 (`pywebview`) using your official local CLIs (`agy`, `codex`, `claude`).

No bundled Chromium, no API keys to paste, and no raw credential files read or stored.

## What's in v3.0

- **Offline rendering engines (`ui/vendor/`)** — Bundled **Highlight.js** (multi-language syntax highlighting), **Mermaid.js** (live SVG diagrams in chat), **KaTeX** (LaTeX math typesetting), and **Inter + JetBrains Mono** fonts. Zero CDN requests at runtime.
- **Multi-provider AI switching** — Switch between **Google Antigravity (`agy`)**, **OpenAI Codex (`codex`)**, and **Claude Code (`claude`)** inside one custom frosted-glass popover (grouped models + inline Thinking depth bar).
- **Full 5-tab Workspace Drawer (`Ctrl+E`, draggable resizer)**:
  - **Files:** Browse, create (`+ New`), inline **Edit & Save (`Ctrl+S`)**, delete, Explorer shortcut, one-click attach.
  - **Search:** Fast text search across all project files with line numbers and click-to-open.
  - **Git:** Live branch, Stage / Stage All / Unstage / Undo, color-coded unified diff viewer, **Commit**, **AI Commit Message**, **Pull / Push**, recent commits log, and **Review** diff with AI.
  - **Terminal:** Live streaming PowerShell runner with quick chips, history (`↑`/`↓`), Stop, and **Ask AI to fix** on failed commands.
  - **Preview:** Sandboxed live HTML preview (`iframe srcdoc`) with Reload + **Preview** button on HTML code blocks in chat.
- **Command Palette (`Ctrl+Shift+P`) & Usage Stats** — 17-action instant keyboard palette, local SQLite analytics (chats, messages, tokens by provider, top models), and live PC CPU / Aphelion RAM telemetry (`psutil`).
- **11 Built-in Prompt Presets** — Coder, Reviewer, Bug detective, System architect, Test writer, Security auditor, Docs writer, Refactor coach, Performance tuner, Tutor, and Default.
- **Native Windows 11 app** — Embedded PE metadata, dark titlebar (`#141414`), `AppUserModelID`, Start Menu + Desktop shortcuts, and Settings → Apps registration (`python install_windows.py`).
- **Discord Rich Presence** — Pure-Python Windows named-pipe IPC client with **Test** and **Get ID** buttons inside Settings.

## Requirements

- Windows 10/11 with Microsoft Edge WebView2 Runtime (preinstalled on Windows 11)
- At least one installed & authenticated local CLI: `agy`, `codex`, or `claude`
- Python 3.12+ (only needed to run from source or rebuild)

## Quick start

Download `Aphelion.exe` from the [Releases](https://github.com/nihal-forreaal/aphelion-desk/releases) page and launch it.

### Run from source

```powershell
git clone https://github.com/nihal-forreaal/aphelion-desk.git
cd aphelion-desk
pip install -r requirements.txt
python make_icon.py
python app.py
```

### Build standalone `.exe`

```powershell
python build_exe.py
```

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+N` | New chat |
| `Ctrl+K` | Search chats |
| `Ctrl+E` | Toggle Workspace drawer (Files / Changes / Terminal) |
| `@` | Fuzzy-attach a file from your project folder |
| `/` | Slash commands menu |
| `Enter` | Send message (configurable in Settings) |
| `Shift+Enter` | Insert newline |
| `Esc` | Close popup/modal or stop active reply |

## Architecture

```text
app.py                  # WebView2 window launcher and clean shutdown
backend/
  agy_bridge.py         # Official Google Antigravity (agy) warm stream-json bridge
  providers.py          # Official OpenAI Codex & Claude Code streaming adapters
  workspace.py          # Safe file tree/preview/writer, git diff/stage, live terminal
  discord_rpc.py        # Pure-Python Windows Discord IPC Rich Presence client
  api.py                # pywebview JS-to-Python bridge & native dialogs
  db.py                 # Local SQLite persistence (%LOCALAPPDATA%\AphelionApp\aphelion.db)
ui/
  index.html            # Calm Codex-style layout + collapsible Workspace drawer
  styles.css            # Neutral charcoal theme + diff/drawer/autocomplete styles
  app.js                # State, Markdown/syntax highlighter, @mentions, slash cmds
make_icon.py            # Pure-Python minimal monochrome ICO + PNG generator
build_exe.py            # PyInstaller single-file build script
```

## Privacy

- Aphelion never reads or stores OAuth tokens, API keys, or keychain entries. All model calls go through official local CLIs.
- File writes and reads inside the Workspace drawer are path-traversal guarded to stay strictly inside your selected project folder.
- Chats, prompts, and settings remain local in `%LOCALAPPDATA%\AphelionApp\aphelion.db`.

## License

[MIT](LICENSE)

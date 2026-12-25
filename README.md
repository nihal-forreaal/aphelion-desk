# Aphelion

A fast, lightweight Windows desktop AI coding studio — calm like Codex on the surface, full multi-agent IDE power one click away. Built on Python and Edge WebView2 (`pywebview`) using your official local CLIs (`agy`, `codex`, `claude`).

No bundled Chromium, no API keys to paste, and no raw credential files read or stored.

## What's in v2.0

- **Multi-provider AI switching** — Seamlessly switch between **Google Antigravity (`agy`)**, **OpenAI Codex (`codex`)**, and **Claude Code (`claude`)** right inside the composer. Uses only official local CLI binaries with real-time streaming.
- **Calm Codex-style default workspace** — Neutral charcoal palette, minimal top bar, simple **Ask / Build** toggle, welcoming home screen, and a crisp white circular Send button.
- **Collapsible Workspace Drawer (`Ctrl+E`)** with draggable split-pane resizer:
  - **Files:** Searchable project file tree, syntax-highlighted preview, Explorer shortcut, one-click attach.
  - **Changes (Git):** Live branch, modified/added/deleted files, color-coded unified diff viewer, Stage / Unstage / Undo, and one-click **Review** diff with AI.
  - **Terminal:** Live streaming PowerShell runner, quick command chips, command history, Stop button, and automatic **Ask AI to fix** button on non-zero exit codes.
- **Composer superpowers** — Type **`@`** to fuzzy-attach project files, or **`/`** for quick commands (`/new`, `/ask`, `/build`, `/files`, `/diff`, `/terminal`, `/export`, `/settings`).
- **Pro chat & code controls** — Pin favorite chats, **Retry** assistant replies, **Edit & resend** user messages, **Save** any code block directly to your project folder, and **Export** chats to Markdown.
- **Discord Rich Presence** — Pure-Python Windows named-pipe IPC client (zero extra dependencies). Configure your free Discord App ID in **Settings → Discord Rich Presence** (upload `ui/aphelion-logo.png` as asset name `aphelion`). Chat titles stay private unless opted in.
- **Minimal monochrome logo** — Simple open-arc mark (`ui/aphelion.ico` and `ui/aphelion-logo.png`).
- **Tiny footprint** — Standalone ~16.7 MB `.exe` powered by Windows 11's built-in Edge WebView2 runtime.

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

# Aphelion

A lightweight Windows desktop AI chat workspace built on Python and Edge WebView2 (`pywebview`), powered by your official local Google-authenticated Antigravity CLI (`agy`).

No Electron runtime, no API keys to paste, and no raw credential files read or stored.

## Features

- **Google Auth via official `agy` CLI** — Uses `agy login`, `agy login --status`, `agy logout`, `agy models`, and `agy usage`. Shows live account status plus 5-hour and weekly quota bars.
- **Persistent warm streaming** — Keeps an `agy --input-format stream-json --output-format stream-json` process open per active chat so follow-up turns skip startup overhead. Supports stopping active turns (`Esc`) and displays collapsible tool-activity chips.
- **Multi-chat workspace** — Searchable sidebar (`Ctrl+K`), grouped by date, inline rename/delete, stored locally in SQLite (`%LOCALAPPDATA%\AphelionApp\aphelion.db`).
- **Offline Markdown & code viewer** — Renders headings, tables, blockquotes, lists, inline code, and syntax-highlighted fenced code blocks with one-click copy buttons. Zero external CDN requests.
- **File attachments & drag-and-drop** — Native Windows file picker plus drag-and-drop onto the composer (text files up to 400 KB are inlined safely over `stdin`).
- **System prompt presets** — Built-in presets plus custom reusable prompts saved locally per chat or globally.
- **Discord Rich Presence** — Pure-Python Windows named-pipe IPC client (zero extra dependencies). Enable it in **Settings → Discord Rich Presence** with a free App ID from the Discord Developer Portal (upload `ui/aphelion-logo.png` as asset name `aphelion`). Chat titles stay private unless you opt in.
- **Simple geometric icon** — Minimal monochrome open-arc mark (`ui/aphelion.ico` and `ui/aphelion-logo.png`).
- **Tiny footprint** — Standalone ~16.6 MB `.exe` using Windows 11's built-in Edge WebView2 runtime instead of bundling Chromium.

## Requirements

- Windows 10/11 with Microsoft Edge WebView2 Runtime (preinstalled on Windows 11)
- [Antigravity CLI (`agy`)](https://antigravity.google/docs/cli/reference) installed locally
- Python 3.12+ (only needed if running from source or rebuilding)

## Quick start

### Option 1: Download the `.exe`

Download `Aphelion.exe` from the [Releases](https://github.com/nihal-forreaal/aphelion-desk/releases) page and launch it. Click **Sign in with Google** if your `agy` CLI is not already authenticated.

### Option 2: Run from source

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

Output: `dist/Aphelion.exe`

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+N` | New chat |
| `Ctrl+K` | Search chats |
| `Enter` | Send message (configurable in Settings) |
| `Shift+Enter` | Insert newline |
| `Esc` | Stop active generation or close modal |

## Privacy & architecture

- Aphelion never reads, copies, or modifies OS keychains or OAuth token files. All authentication and model requests go through the official `agy` CLI subprocess.
- Conversations, custom prompts, and settings live solely on your machine in `%LOCALAPPDATA%\AphelionApp\aphelion.db`.
- No telemetry or external analytics.

```text
app.py                  # WebView2 window launcher and shutdown hook
backend/
  agy_bridge.py         # Official agy CLI wrapper & persistent stream-json session
  api.py                # pywebview JS-to-Python bridge & native dialogs
  db.py                 # Local SQLite persistence
ui/
  index.html            # Desktop workspace layout
  styles.css            # Cool Obsidian Studio stylesheet
  app.js                # State, Markdown renderer, syntax highlighter, events
make_icon.py            # Pure-Python multi-size ICO generator
build_exe.py            # PyInstaller single-file build script
```

## License

[MIT](LICENSE)

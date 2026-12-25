/* Aphelion v2.0 — Multi-provider coding studio (Google, Codex, Claude) + Files, Git Diff, Terminal */
(function () {
  "use strict";

  const SLASH_COMMANDS = [
    { cmd: "/new", desc: "Start a new chat" },
    { cmd: "/ask", desc: "Switch to Ask mode (read-only safe)" },
    { cmd: "/build", desc: "Switch to Build mode (edit project files)" },
    { cmd: "/files", desc: "Open project Files & Editor drawer" },
    { cmd: "/search", desc: "Search text across project files" },
    { cmd: "/diff", desc: "Open Git Changes, Diff & Commits" },
    { cmd: "/terminal", desc: "Open the integrated Terminal" },
    { cmd: "/preview", desc: "Open Live HTML Preview tab" },
    { cmd: "/stats", desc: "Open Usage & System Monitor" },
    { cmd: "/export", desc: "Export current chat to Markdown" },
    { cmd: "/settings", desc: "Open Settings" },
  ];

  const FALLBACK_AGY_MODELS = [
    { id: "gemini-4-hydrogen-low", name: "Gemini Hydrogen (Low)" },
    { id: "gemini-4-hydrogen-medium", name: "Gemini Hydrogen (Medium)" },
    { id: "gemini-4-hydrogen-high", name: "Gemini Hydrogen (High)" },
    { id: "gemini-4-hydrogen-xhigh", name: "Gemini Hydrogen (XHigh)" },
    { id: "gemini-helium-low", name: "Gemini Helium (Low)" },
    { id: "gemini-helium-medium", name: "Gemini Helium (Medium)" },
    { id: "gemini-helium-high", name: "Gemini Helium (High)" },
    { id: "gemini-helium-xhigh", name: "Gemini Helium (XHigh)" },
  ];

  const DEFAULT_PROVIDERS = [
    { id: "agy", name: "Google", installed: true, models: FALLBACK_AGY_MODELS },
    {
      id: "codex",
      name: "Codex",
      installed: false,
      models: [
        { id: "default", name: "Codex Default" },
        { id: "gpt-5.4-codex", name: "GPT-5.4 Codex" },
        { id: "gpt-5.3-codex", name: "GPT-5.3 Codex" },
        { id: "gpt-5.1-codex-mini", name: "Codex Mini" },
      ],
    },
    {
      id: "claude",
      name: "Claude",
      installed: false,
      models: [
        { id: "default", name: "Claude Default" },
        { id: "sonnet", name: "Claude Sonnet" },
        { id: "opus", name: "Claude Opus" },
        { id: "haiku", name: "Claude Haiku" },
      ],
    },
  ];

  const state = {
    chats: [],
    activeChatId: null,
    activeChat: null,
    messages: [],
    prompts: [],
    models: [],
    providers: DEFAULT_PROVIDERS,
    provider: "agy",
    settings: {},
    auth: { signed_in: false, cli_found: false, email: "", method: "" },
    usage: [],
    clis: [],
    pendingAttachments: [],
    streaming: null,
    selectedPromptId: null,
    renameChatId: null,
    pendingSaveCode: "",
    searchQuery: "",
    // Workspace drawer state
    drawerOpen: false,
    drawerTab: "files",
    wsFiles: [],
    wsPreviewFile: null,
    gitStatus: { is_repo: false, branch: "", files: [] },
    selectedDiffFile: "",
    termOutput: "",
    termHistory: [],
    termHistIdx: -1,
    termLastError: null, // { command, output, exit_code }
    // Autocomplete state
    acMode: null, // "slash" | "mention" | null
    acItems: [],
    acIndex: 0,
    acRange: null,
  };

  const $ = (id) => document.getElementById(id);
  const api = () => window.pywebview && window.pywebview.api;

  const escapeHtml = (s) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");

  let toastTimer = null;
  function showToast(msg, ms = 2500) {
    const el = $("toast");
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, ms);
  }

  function formatBytes(bytes) {
    if (!bytes && bytes !== 0) return "";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function setStatus(text) {
    $("status-line").textContent = text;
  }

  function scrollToBottom(force = false) {
    const scroller = $("chat-scroll");
    const nearBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 150;
    if (force || nearBottom) scroller.scrollTop = scroller.scrollHeight;
  }

  function autoResizeComposer() {
    const ta = $("composer-input");
    ta.style.height = "auto";
    ta.style.height = Math.min(ta.scrollHeight, 200) + "px";
  }

  function updateSendButtonState() {
    const hasText = Boolean($("composer-input").value.trim()) || state.pendingAttachments.length > 0;
    $("btn-send").disabled = !hasText && !state.streaming;
  }

  function groupLabel(ts) {
    const d = new Date(ts * 1000);
    const now = new Date();
    const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const t = d.getTime();
    if (t >= startToday) return "Today";
    if (t >= startToday - 86400000) return "Yesterday";
    if (now.getTime() - t < 7 * 86400000) return "Previous 7 days";
    return "Earlier";
  }

  // --- Syntax highlighter ---
  const KEYWORDS = new Set([
    "async", "await", "break", "case", "catch", "class", "const", "continue",
    "def", "default", "delete", "elif", "else", "enum", "export", "extends",
    "false", "False", "finally", "fn", "for", "from", "func", "function",
    "if", "impl", "import", "in", "interface", "is", "lambda", "let", "match",
    "new", "None", "null", "pass", "pub", "raise", "return", "self", "static",
    "struct", "switch", "this", "throw", "true", "True", "try", "type",
    "typeof", "undefined", "use", "var", "void", "while", "with", "yield",
    "and", "or", "not", "SELECT", "FROM", "WHERE", "INSERT", "UPDATE", "DELETE",
    "CREATE", "TABLE", "JOIN", "ORDER", "BY", "LIMIT",
  ]);

  function highlightCode(raw, lang) {
    const code = String(raw || "");
    const lower = (lang || "").toLowerCase();
    const isHashComment = ["py", "python", "sh", "bash", "ps1", "powershell", "yaml", "yml", "toml", "ruby", "rb"].includes(lower);
    const tokenRe = isHashComment
      ? /(#[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g
      : /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|--[^\n]*|`(?:\\.|[^`\\])*`|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g;
    let out = "";
    let last = 0;
    let m;
    while ((m = tokenRe.exec(code)) !== null) {
      out += escapeHtml(code.slice(last, m.index));
      const tok = m[0];
      if (tok.startsWith("//") || tok.startsWith("/*") || tok.startsWith("#") || tok.startsWith("--")) {
        out += `<span class="tok-com">${escapeHtml(tok)}</span>`;
      } else if (tok.startsWith('"') || tok.startsWith("'") || tok.startsWith("`")) {
        out += `<span class="tok-str">${escapeHtml(tok)}</span>`;
      } else if (/^\d/.test(tok)) {
        out += `<span class="tok-num">${escapeHtml(tok)}</span>`;
      } else if (KEYWORDS.has(tok)) {
        out += `<span class="tok-kw">${escapeHtml(tok)}</span>`;
      } else if (code[tokenRe.lastIndex] === "(") {
        out += `<span class="tok-fn">${escapeHtml(tok)}</span>`;
      } else {
        out += escapeHtml(tok);
      }
      last = tokenRe.lastIndex;
    }
    out += escapeHtml(code.slice(last));
    return out;
  }

  // --- Safe Markdown renderer ---
  function renderInline(raw) {
    const codeSpans = [];
    let s = String(raw).replace(/`([^`\n]+)`/g, (_, code) => {
      const idx = codeSpans.length;
      codeSpans.push(`<code>${escapeHtml(code)}</code>`);
      return `\u0000C${idx}\u0000`;
    });
    s = escapeHtml(s);
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|mailto:[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    s = s.replace(/\*\*\*([^*]+)\*\*\*/g, "<strong><em>$1</em></strong>");
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/__([^_]+)__/g, "<strong>$1</strong>");
    s = s.replace(/\*([^*\n]+)\*/g, "<em>$1</em>");
    s = s.replace(/~~([^~]+)~~/g, "<del>$1</del>");
    s = s.replace(/\u0000C(\d+)\u0000/g, (_, i) => codeSpans[Number(i)] || "");
    return s;
  }

  function renderMarkdown(md) {
    const src = String(md || "").replace(/\r\n/g, "\n");
    const blocks = [];
    const replaced = src.replace(/```([A-Za-z0-9_+#.-]*)\n?([\s\S]*?)(?:```|$)/g, (_, lang, code) => {
      const idx = blocks.length;
      const safeLang = (lang || "").trim();
      const trimmed = code.replace(/\n$/, "");
      blocks.push(
        `<div class="code-block" data-lang="${escapeHtml(safeLang)}" data-code="${escapeHtml(trimmed)}">` +
          `<div class="code-head"><span>${escapeHtml(safeLang || "code")}</span>` +
          `<div class="code-head-actions">` +
            `<button class="copy-code-btn save-code-btn" type="button" title="Save snippet to a file in your project folder">Save</button>` +
            `<button class="copy-code-btn copy-only-btn" type="button">Copy</button>` +
          `</div></div>` +
          `<pre><code>${highlightCode(trimmed, safeLang)}</code></pre>` +
        `</div>`
      );
      return `\n\u0000B${idx}\u0000\n`;
    });

    const lines = replaced.split("\n");
    const html = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i++; continue; }
      const bm = line.match(/^\u0000B(\d+)\u0000$/);
      if (bm) { html.push(blocks[Number(bm[1])] || ""); i++; continue; }
      const h = line.match(/^(#{1,4})\s+(.*)$/);
      if (h) { html.push(`<h${h[1].length}>${renderInline(h[2])}</h${h[1].length}>`); i++; continue; }
      if (/^(\*{3,}|-{3,}|_{3,})\s*$/.test(line.trim())) { html.push("<hr />"); i++; continue; }
      if (/^>\s?/.test(line)) {
        const q = [];
        while (i < lines.length && /^>\s?/.test(lines[i])) { q.push(renderInline(lines[i].replace(/^>\s?/, ""))); i++; }
        html.push(`<blockquote>${q.join("<br />")}</blockquote>`);
        continue;
      }
      if (line.includes("|") && i + 1 < lines.length && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?\s*$/.test(lines[i + 1])) {
        const parseRow = (r) => r.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
        const headers = parseRow(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].includes("|") && lines[i].trim()) { rows.push(parseRow(lines[i])); i++; }
        html.push(`<table><thead><tr>${headers.map((c) => `<th>${renderInline(c)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${renderInline(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`);
        continue;
      }
      if (/^\s*[-*+]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) { items.push(`<li>${renderInline(lines[i].replace(/^\s*[-*+]\s+/, ""))}</li>`); i++; }
        html.push(`<ul>${items.join("")}</ul>`);
        continue;
      }
      if (/^\s*\d+[.)]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) { items.push(`<li>${renderInline(lines[i].replace(/^\s*\d+[.)]\s+/, ""))}</li>`); i++; }
        html.push(`<ol>${items.join("")}</ol>`);
        continue;
      }
      const pLines = [];
      while (i < lines.length && lines[i].trim() && !/^\u0000B\d+\u0000$/.test(lines[i]) && !/^(#{1,4})\s+/.test(lines[i]) && !/^>\s?/.test(lines[i]) && !/^\s*[-*+]\s+/.test(lines[i]) && !/^\s*\d+[.)]\s+/.test(lines[i])) {
        pLines.push(renderInline(lines[i]));
        i++;
      }
      html.push(`<p>${pLines.join("<br />")}</p>`);
    }
    return html.join("");
  }

  // --- Rendering ---
  function renderAuth() {
    const email = $("auth-email");
    const sub = $("auth-sub");
    const actionBtn = $("btn-auth-action");
    const banner = $("auth-banner");
    const quotaEl = $("quota-bars");
    const avatar = $("auth-avatar");

    if (!state.auth.cli_found) {
      email.textContent = "Google CLI missing";
      sub.textContent = "Install agy or use Codex/Claude";
      actionBtn.textContent = "Retry";
      avatar.textContent = "!";
      banner.hidden = state.provider !== "agy";
      quotaEl.hidden = true;
      return;
    }

    if (state.auth.signed_in) {
      email.textContent = state.auth.email || "Google connected";
      sub.textContent = "Connected";
      actionBtn.textContent = "Sign out";
      avatar.textContent = (state.auth.email || "G").trim().charAt(0).toUpperCase() || "G";
      banner.hidden = true;
    } else {
      email.textContent = "Not signed in";
      sub.textContent = "Google account";
      actionBtn.textContent = "Sign in";
      avatar.textContent = "?";
      banner.hidden = state.provider !== "agy";
    }

    if (state.usage && state.usage.length && state.auth.signed_in) {
      quotaEl.hidden = false;
      quotaEl.innerHTML = state.usage
        .map((q) => {
          const pct = Math.max(0, Math.min(100, Number(q.percent) || 0));
          const cls = pct <= 15 ? "low" : pct <= 35 ? "warn" : "";
          const label = q.window.replace(" Limit Remaining", "").replace(" Limit", "");
          return `<div class="quota-row"><div class="quota-label"><span>${escapeHtml(label)}</span><span>${pct}% left</span></div><div class="quota-track"><div class="quota-fill ${cls}" style="width:${pct}%"></div></div></div>`;
        })
        .join("");
    } else {
      quotaEl.hidden = true;
    }
  }

  function renderProvidersAndModels() {
    const pSel = $("provider-select");
    const activeProvider = (state.activeChat && state.activeChat.provider) || state.provider || state.settings.default_provider || "agy";
    state.provider = activeProvider;

    const provs = state.providers && state.providers.length ? state.providers : DEFAULT_PROVIDERS;
    pSel.innerHTML = provs
      .map((p) => `<option value="${escapeHtml(p.id)}" ${p.installed ? "" : "disabled"}>${escapeHtml(p.name)}${p.installed ? "" : " (not installed)"}</option>`)
      .join("");
    if (provs.some((p) => p.id === activeProvider && p.installed)) pSel.value = activeProvider;
    else {
      const firstInst = provs.find((p) => p.installed);
      if (firstInst) { state.provider = firstInst.id; pSel.value = firstInst.id; }
    }

    const mSel = $("model-select");
    let list;
    if (state.provider === "agy") {
      list = state.models && state.models.length ? state.models : FALLBACK_AGY_MODELS;
    } else {
      const found = provs.find((p) => p.id === state.provider);
      list = (found && found.models && found.models.length) ? found.models : [{ id: "default", name: `${state.provider} Default` }];
    }
    mSel.innerHTML = list.map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.name)}</option>`).join("");
    const preferred = (state.activeChat && state.activeChat.provider === state.provider && state.activeChat.model)
      || (state.provider === "agy" ? state.settings.default_model : "default");
    if (list.some((m) => m.id === preferred)) mSel.value = preferred;
    else if (list.length) mSel.value = list[0].id;

    $("effort-select").value = (state.activeChat && state.activeChat.effort) || state.settings.default_effort || "medium";
    const activeMode = (state.activeChat && state.activeChat.mode) || state.settings.default_mode || "plan";
    $("mode-select").value = activeMode;
    document.querySelectorAll(".mode-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.mode === activeMode || (activeMode === "auto" && btn.dataset.mode === "accept-edits"));
    });
    renderModelPicker();
    renderAuth();
  }

  const MODEL_DESCS = {
    "hydrogen": "Fast everyday coding & chat",
    "helium": "Stronger reasoning for hard tasks",
    "default": "Recommended default model",
    "gpt-5.4-codex": "Latest flagship coding model",
    "gpt-5.3-codex": "Fast & balanced coding model",
    "gpt-5.1-codex-mini": "Quick lightweight edits",
    "sonnet": "Balanced speed & intelligence",
    "opus": "Deep reasoning & architecture",
    "haiku": "Fastest lightweight replies",
  };

  const EFFORT_LABELS = { low: "Low", medium: "Medium", high: "High", xhigh: "Extra" };

  function _agyBaseInfo(modelId) {
    const m = String(modelId || "").match(/^(gemini-(?:4-)?(?:hydrogen|helium))(?:-(low|medium|high|xhigh))?$/i);
    if (!m) return null;
    const raw = m[1].toLowerCase();
    const isHydrogen = raw.includes("hydrogen");
    return {
      family: isHydrogen ? "hydrogen" : "helium",
      prefix: m[1],
      title: isHydrogen ? "Gemini Hydrogen" : "Gemini Helium",
      short: isHydrogen ? "Hydrogen" : "Helium",
      effort: (m[2] || "medium").toLowerCase(),
    };
  }

  function renderModelPicker() {
    const triggerBtn = $("btn-model-picker");
    const provLabel = $("model-trigger-provider");
    const modelLabel = $("model-trigger-label");
    if (!triggerBtn || !provLabel || !modelLabel) return;

    const provs = state.providers && state.providers.length ? state.providers : DEFAULT_PROVIDERS;
    const curProvObj = provs.find((p) => p.id === state.provider) || provs[0];
    const curModelId = $("model-select").value || "";
    const curModelOpt = $("model-select").options[$("model-select").selectedIndex];
    const curModelName = curModelOpt ? curModelOpt.textContent : curModelId;

    provLabel.textContent = curProvObj ? curProvObj.name : "Google";
    const info = state.provider === "agy" ? _agyBaseInfo(curModelId) : null;
    if (info) {
      modelLabel.textContent = `${info.short} · ${EFFORT_LABELS[info.effort] || info.effort}`;
    } else {
      modelLabel.textContent = curModelName.replace(/^Claude\s+/i, "").replace(/^Codex\s+/i, "") || "Default";
    }

    // Provider tabs
    $("mp-tabs").innerHTML = provs
      .map(
        (p) =>
          `<button type="button" class="mp-tab ${p.id === state.provider ? "active" : ""}" data-prov="${escapeHtml(p.id)}" ${p.installed ? "" : "disabled"} title="${p.installed ? p.name : p.name + " CLI not installed"}">` +
            escapeHtml(p.name) +
          `</button>`
      )
      .join("");

    const checkSvg = `<svg class="mp-check" viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5l3 3 6-6.5"/></svg>`;

    if (state.provider === "agy") {
      // Group Google models cleanly into Hydrogen & Helium + separate Thinking depth bar
      const list = state.models && state.models.length ? state.models : FALLBACK_AGY_MODELS;
      const families = new Map();
      for (const m of list) {
        const fi = _agyBaseInfo(m.id);
        if (fi && !families.has(fi.family)) {
          families.set(fi.family, {
            family: fi.family,
            prefix: fi.prefix,
            title: fi.title,
            desc: MODEL_DESCS[fi.family] || "Gemini model",
          });
        }
      }
      const activeFamily = info ? info.family : "hydrogen";
      const activeEffort = info ? info.effort : ($("effort-select").value || "medium");

      if (families.size) {
        $("mp-list").innerHTML = Array.from(families.values())
          .map(
            (f) =>
              `<button type="button" class="mp-item ${f.family === activeFamily ? "active" : ""}" data-family="${escapeHtml(f.family)}" data-prefix="${escapeHtml(f.prefix)}">` +
                `<span class="mp-item-copy"><span class="mp-item-name">${escapeHtml(f.title)}</span><span class="mp-item-desc">${escapeHtml(f.desc)}</span></span>` +
                checkSvg +
              `</button>`
          )
          .join("");
        $("mp-effort-wrap").hidden = false;
        document.querySelectorAll(".mp-effort-btn").forEach((b) => {
          b.classList.toggle("active", b.dataset.effort === activeEffort);
        });
      } else {
        $("mp-list").innerHTML = list
          .map(
            (m) =>
              `<button type="button" class="mp-item ${m.id === curModelId ? "active" : ""}" data-model="${escapeHtml(m.id)}">` +
                `<span class="mp-item-copy"><span class="mp-item-name">${escapeHtml(m.name)}</span></span>` +
                checkSvg +
              `</button>`
          )
          .join("");
        $("mp-effort-wrap").hidden = true;
      }
    } else {
      const models = (curProvObj && curProvObj.models) || [{ id: "default", name: "Default" }];
      $("mp-list").innerHTML = models
        .map(
          (m) =>
            `<button type="button" class="mp-item ${m.id === curModelId ? "active" : ""}" data-model="${escapeHtml(m.id)}">` +
              `<span class="mp-item-copy"><span class="mp-item-name">${escapeHtml(m.name)}</span><span class="mp-item-desc">${escapeHtml(MODEL_DESCS[m.id] || "")}</span></span>` +
              checkSvg +
            `</button>`
        )
        .join("");
      $("mp-effort-wrap").hidden = true;
    }
  }

  function setModelPopoverOpen(open) {
    const pop = $("model-popover");
    const btn = $("btn-model-picker");
    if (!pop || !btn) return;
    pop.hidden = !open;
    btn.setAttribute("aria-expanded", open ? "true" : "false");
    if (open) renderModelPicker();
  }

  function renderActivePromptLabel() {
    const pid = (state.activeChat && state.activeChat.prompt_id) || state.settings.default_prompt_id;
    const found = state.prompts.find((p) => p.id === pid);
    const label = found ? found.name : "Custom";
    const setEl = $("setting-prompt-name");
    if (setEl) setEl.value = label;
  }

  function renderWorkspaceBadge() {
    const badge = $("workspace-badge");
    const ws = state.settings.workspace_dir || "";
    if (ws) {
      const parts = ws.replace(/\\/g, "/").split("/");
      badge.textContent = parts[parts.length - 1] || ws;
      badge.title = ws;
    } else {
      badge.textContent = "Select folder";
      badge.title = "Choose a project folder on your PC";
    }
    $("chat-heading").textContent = (state.activeChat && state.activeChat.title) || "New chat";
    $("btn-export-chat").hidden = !state.activeChatId;
  }

  function renderChatList() {
    const listEl = $("chat-list");
    if (!state.chats.length) {
      listEl.innerHTML = `<div class="chat-group-label" style="padding-top:16px;text-align:center;">No chats yet</div>`;
      return;
    }
    const groups = new Map();
    for (const c of state.chats) {
      const label = c.pinned ? "Pinned" : groupLabel(c.updated_at);
      if (!groups.has(label)) groups.set(label, []);
      groups.get(label).push(c);
    }
    let html = "";
    for (const [label, items] of groups.entries()) {
      html += `<div class="chat-group-label">${escapeHtml(label)}</div>`;
      for (const c of items) {
        const active = c.id === state.activeChatId ? "active" : "";
        const pinMark = c.pinned ? `<span class="chat-item-pin" title="Pinned">★</span>` : "";
        html +=
          `<div class="chat-item ${active}" data-id="${escapeHtml(c.id)}">` +
            pinMark +
            `<span class="chat-item-title">${escapeHtml(c.title)}</span>` +
            `<div class="chat-item-actions">` +
              `<button class="mini-btn" data-action="pin" data-id="${escapeHtml(c.id)}" title="${c.pinned ? "Unpin" : "Pin"}">${c.pinned ? "★" : "☆"}</button>` +
              `<button class="mini-btn" data-action="rename" data-id="${escapeHtml(c.id)}" title="Rename">✎</button>` +
              `<button class="mini-btn del" data-action="delete" data-id="${escapeHtml(c.id)}" title="Delete">×</button>` +
            `</div>` +
          `</div>`;
      }
    }
    listEl.innerHTML = html;
  }

  function renderAttachments() {
    const strip = $("attachment-strip");
    if (!state.pendingAttachments.length) { strip.hidden = true; strip.innerHTML = ""; return; }
    strip.hidden = false;
    strip.innerHTML = state.pendingAttachments
      .map(
        (a, idx) =>
          `<div class="attach-pill"><span>${escapeHtml(a.name)}</span>` +
          `<span class="size">${escapeHtml(formatBytes(a.size))}</span>` +
          `<button type="button" data-remove-idx="${idx}" aria-label="Remove">×</button></div>`
      )
      .join("");
  }

  function buildActivitiesHtml(activities) {
    if (!activities || !activities.length) return "";
    return activities
      .map((a) => `<span class="activity-chip ${a.state === "ACTIVE" ? "active" : ""}">${escapeHtml(a.label || a.step_type || "Step")}</span>`)
      .join("");
  }

  function buildMetaHtml(msg) {
    const showUsage = state.settings.show_usage_stats !== "false";
    const parts = [];
    if (showUsage && msg.meta) {
      if (msg.meta.duration_seconds) parts.push(`${Number(msg.meta.duration_seconds).toFixed(1)}s`);
      if (msg.meta.usage && msg.meta.usage.total_tokens) parts.push(`${Number(msg.meta.usage.total_tokens).toLocaleString()} tokens`);
    }
    return (
      `<div class="msg-meta">` +
        (parts.length ? `<span>${escapeHtml(parts.join(" · "))}</span>` : "") +
        `<button type="button" class="copy-msg-btn">Copy</button>` +
        `<button type="button" class="retry-msg-btn">Retry</button>` +
      `</div>`
    );
  }

  function createMessageNode(msg) {
    const wrap = document.createElement("article");
    wrap.className = `msg msg-${msg.role}`;
    wrap.dataset.msgId = msg.id;

    if (msg.role === "user") {
      if (msg.attachments && msg.attachments.length) {
        const chips = document.createElement("div");
        chips.className = "msg-attach-list";
        chips.innerHTML = msg.attachments.map((a) => `<span class="msg-attach-chip">${escapeHtml(a.name)}</span>`).join("");
        wrap.appendChild(chips);
      }
      const bubble = document.createElement("div");
      bubble.className = "msg-user-bubble";
      bubble.textContent = msg.content;
      wrap.appendChild(bubble);
      const acts = document.createElement("div");
      acts.className = "msg-user-actions";
      acts.innerHTML = `<button type="button" class="edit-user-btn">Edit & resend</button>`;
      wrap.appendChild(acts);
      return wrap;
    }

    const head = document.createElement("div");
    head.className = "msg-assistant-head";
    const modelName = (msg.meta && msg.meta.model_label) || "Aphelion";
    head.innerHTML =
      `<span class="msg-assistant-badge" aria-hidden="true">` +
        `<svg viewBox="0 0 20 20" width="13" height="13">` +
          `<path d="M10.9 4.9A5.2 5.2 0 1 0 15.1 9.1" fill="none" stroke="#F5F5F5" stroke-width="1.85" stroke-linecap="round" />` +
          `<circle cx="13.7" cy="6.3" r="1.45" fill="#F5F5F5" />` +
        `</svg>` +
      `</span><span>${escapeHtml(modelName)}</span>`;
    wrap.appendChild(head);

    const acts = document.createElement("div");
    acts.className = "msg-activities";
    acts.innerHTML = buildActivitiesHtml(msg.activities);
    if (!msg.activities || !msg.activities.length) acts.hidden = true;
    wrap.appendChild(acts);

    if (msg.meta && msg.meta.error && !msg.content) {
      const err = document.createElement("div");
      err.className = "msg-error";
      err.textContent = msg.meta.error;
      wrap.appendChild(err);
      wrap.insertAdjacentHTML("beforeend", buildMetaHtml(msg));
      return wrap;
    }

    const body = document.createElement("div");
    body.className = "msg-body";
    body.innerHTML = renderMarkdown(msg.content);
    wrap.appendChild(body);

    if (msg.meta && msg.meta.error) {
      const err = document.createElement("div");
      err.className = "msg-error";
      err.textContent = msg.meta.error;
      wrap.appendChild(err);
    }
    wrap.insertAdjacentHTML("beforeend", buildMetaHtml(msg));
    return wrap;
  }

  function renderMessages() {
    const empty = $("empty-state");
    const box = $("messages");
    box.innerHTML = "";
    if (!state.messages.length && !state.streaming) { empty.hidden = false; return; }
    empty.hidden = true;
    for (const m of state.messages) box.appendChild(createMessageNode(m));
    scrollToBottom(true);
  }

  function setStreamingUI(active) {
    $("btn-stop").hidden = !active;
    $("btn-send").hidden = active;
    setStatus(active ? "Thinking..." : "Ready");
    updateSendButtonState();
  }

  // --- Workspace Drawer (Files / Changes / Terminal) ---
  function toggleDrawer(open, tab) {
    const willOpen = open !== undefined ? open : !state.drawerOpen;
    state.drawerOpen = willOpen;
    $("ws-drawer").hidden = !willOpen;
    $("drawer-resizer").hidden = !willOpen;
    $("btn-toggle-drawer").classList.toggle("active", willOpen);
    if (tab) switchDrawerTab(tab);
    else if (willOpen) refreshWorkspaceTab();
  }

  function switchDrawerTab(tab) {
    state.drawerTab = tab;
    document.querySelectorAll(".drawer-tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === tab));
    $("pane-files").hidden = tab !== "files";
    $("pane-changes").hidden = tab !== "changes";
    $("pane-terminal").hidden = tab !== "terminal";
    if ($("pane-search")) $("pane-search").hidden = tab !== "search";
    if ($("pane-preview")) $("pane-preview").hidden = tab !== "preview";
    refreshWorkspaceTab();
  }

  async function refreshWorkspaceTab() {
    if (!state.drawerOpen) return;
    if (state.drawerTab === "files") {
      await loadWorkspaceFiles($("ws-file-search").value || "");
    } else if (state.drawerTab === "changes") {
      await loadGitChanges();
    }
  }

  async function loadWorkspaceFiles(query = "") {
    const listEl = $("ws-file-list");
    if (!state.settings.workspace_dir) {
      listEl.innerHTML = `<div class="pane-empty">Click <strong>Select folder</strong> at the top to browse your project files.</div>`;
      return;
    }
    const files = await api().ws_list_files(query);
    state.wsFiles = files || [];
    if (!state.wsFiles.length) {
      listEl.innerHTML = `<div class="pane-empty">No matching files.</div>`;
      return;
    }
    listEl.innerHTML = state.wsFiles
      .map(
        (f) =>
          `<button type="button" class="ws-file-row ${state.wsPreviewFile && state.wsPreviewFile.path === f.path ? "active" : ""}" data-path="${escapeHtml(f.path)}">` +
            `<span class="fname" title="${escapeHtml(f.path)}">${escapeHtml(f.path)}</span>` +
            `<span class="fsize">${escapeHtml(formatBytes(f.size))}</span>` +
          `</button>`
      )
      .join("");
  }

  async function openWorkspaceFilePreview(relPath) {
    const res = await api().ws_read_file(relPath);
    if (!res || res.error) { showToast(res ? res.error : "Could not open file"); return; }
    state.wsPreviewFile = res;
    $("ws-preview-path").textContent = res.path;
    const codeEl = $("ws-preview-code");
    if (res.binary) codeEl.textContent = "(Binary file preview unavailable)";
    else if (res.too_large) codeEl.textContent = `(File exceeds 500 KB preview limit: ${formatBytes(res.size)})`;
    else codeEl.innerHTML = highlightCode(res.content || "", res.ext || "");
    $("ws-file-preview").hidden = false;
    loadWorkspaceFiles($("ws-file-search").value || "");
  }

  async function loadGitChanges() {
    const st = await api().ws_git_status();
    state.gitStatus = st || { is_repo: false, branch: "", files: [] };
    const badge = $("changes-count");
    const count = (st && st.files ? st.files.length : 0);
    badge.textContent = String(count);
    badge.hidden = count === 0;

    const branchEl = $("git-branch");
    const listEl = $("git-changes-list");
    const viewer = $("git-diff-viewer");
    if (!st || !st.is_repo) {
      branchEl.textContent = "Not a git repo";
      listEl.innerHTML = `<div class="pane-empty">${escapeHtml((st && st.error) || "Select a git project folder.")}</div>`;
      viewer.innerHTML = `<div class="pane-empty">No diff to display.</div>`;
      return;
    }
    branchEl.textContent = `⎇ ${st.branch}`;
    if (!st.files.length) {
      listEl.innerHTML = `<div class="pane-empty">Working tree clean — no changes yet.</div>`;
      viewer.innerHTML = `<div class="pane-empty">All files match HEAD.</div>`;
      return;
    }
    listEl.innerHTML = st.files
      .map((f) => {
        const cls = f.status === "Added" || f.status === "Untracked" ? "add" : f.status === "Deleted" ? "del" : "mod";
        const active = f.path === state.selectedDiffFile ? "active" : "";
        return (
          `<div class="change-row ${active}" data-path="${escapeHtml(f.path)}" data-staged="${f.staged ? "1" : "0"}">` +
            `<span class="change-code ${cls}">${escapeHtml(f.code)}</span>` +
            `<span class="change-path" title="${escapeHtml(f.path)}">${escapeHtml(f.path)}</span>` +
            `<button type="button" class="mini-btn" data-git="${f.staged ? "unstage" : "stage"}" data-path="${escapeHtml(f.path)}" title="${f.staged ? "Unstage" : "Stage"}">${f.staged ? "−" : "+"}</button>` +
            `<button type="button" class="mini-btn del" data-git="discard" data-path="${escapeHtml(f.path)}" title="Undo changes">↩</button>` +
          `</div>`
        );
      })
      .join("");
    if (state.selectedDiffFile) await showDiffFor(state.selectedDiffFile, false);
  }

  function renderUnifiedDiff(text) {
    if (!text || !text.trim()) return `<div class="pane-empty">No diff output.</div>`;
    return text
      .split("\n")
      .map((ln) => {
        let cls = "";
        if (ln.startsWith("@@")) cls = "hunk";
        else if (ln.startsWith("+++") || ln.startsWith("---") || ln.startsWith("diff ") || ln.startsWith("index ")) cls = "meta";
        else if (ln.startsWith("+")) cls = "add";
        else if (ln.startsWith("-")) cls = "del";
        return `<div class="diff-line ${cls}">${escapeHtml(ln || " ")}</div>`;
      })
      .join("");
  }

  async function showDiffFor(relPath, staged) {
    state.selectedDiffFile = relPath;
    const res = await api().ws_git_diff(relPath, staged);
    $("git-diff-viewer").innerHTML = renderUnifiedDiff((res && res.diff) || "");
    document.querySelectorAll(".change-row").forEach((r) => r.classList.toggle("active", r.dataset.path === relPath));
  }

  // --- Terminal ---
  function appendTerm(text) {
    state.termOutput += text;
    if (state.termOutput.length > 60000) state.termOutput = state.termOutput.slice(-60000);
    const out = $("term-output");
    out.textContent = state.termOutput;
    out.scrollTop = out.scrollHeight;
  }

  async function runTermCommand(cmd) {
    const clean = (cmd || "").trim();
    if (!clean) return;
    if (!state.drawerOpen) toggleDrawer(true, "terminal");
    else if (state.drawerTab !== "terminal") switchDrawerTab("terminal");
    state.termHistory.unshift(clean);
    if (state.termHistory.length > 30) state.termHistory.pop();
    state.termHistIdx = -1;
    state.termLastError = null;
    $("term-fix-bar").hidden = true;
    $("btn-term-run").hidden = true;
    $("btn-term-stop").hidden = false;
    appendTerm(`\n$ ${clean}\n`);
    await api().ws_run_terminal(clean);
  }

  // --- Autocomplete (@file mentions & /slash commands) ---
  function hideAutocomplete() {
    state.acMode = null;
    state.acItems = [];
    state.acIndex = 0;
    state.acRange = null;
    $("autocomplete-menu").hidden = true;
  }

  function renderAutocomplete() {
    const menu = $("autocomplete-menu");
    if (!state.acItems.length) { menu.hidden = true; return; }
    menu.hidden = false;
    menu.innerHTML = state.acItems
      .map(
        (it, idx) =>
          `<button type="button" class="ac-item ${idx === state.acIndex ? "selected" : ""}" data-idx="${idx}">` +
            `<strong>${escapeHtml(it.title)}</strong>` +
            `<span class="ac-desc">${escapeHtml(it.desc || "")}</span>` +
          `</button>`
      )
      .join("");
  }

  async function updateAutocomplete() {
    const ta = $("composer-input");
    const pos = ta.selectionStart || 0;
    const before = ta.value.slice(0, pos);

    // Slash commands only at start of input
    const sm = before.match(/^\/([a-zA-Z]*)$/);
    if (sm) {
      const q = sm[1].toLowerCase();
      state.acMode = "slash";
      state.acRange = [0, pos];
      state.acItems = SLASH_COMMANDS.filter((c) => c.cmd.slice(1).startsWith(q)).map((c) => ({ title: c.cmd, desc: c.desc, value: c.cmd }));
      state.acIndex = 0;
      renderAutocomplete();
      return;
    }

    // @file mentions anywhere after whitespace or start
    const mm = before.match(/(?:^|\s)@([^\s]*)$/);
    if (mm && state.settings.workspace_dir) {
      const q = mm[1];
      const files = await api().ws_list_files(q);
      state.acMode = "mention";
      state.acRange = [pos - q.length - 1, pos];
      state.acItems = (files || []).slice(0, 12).map((f) => ({ title: f.name, desc: f.path, value: f.path }));
      state.acIndex = 0;
      renderAutocomplete();
      return;
    }

    hideAutocomplete();
  }

  async function acceptAutocomplete(item) {
    const ta = $("composer-input");
    const mode = state.acMode;
    const range = state.acRange;
    hideAutocomplete();
    if (!item) return;

    if (mode === "slash") {
      ta.value = "";
      autoResizeComposer();
      updateSendButtonState();
      runSlashCommand(item.value);
      return;
    }

    if (mode === "mention" && range) {
      const fileData = await api().ws_read_file(item.value);
      if (fileData && !fileData.error && !fileData.binary && !fileData.too_large) {
        if (!state.pendingAttachments.some((a) => a.path === fileData.full_path)) {
          state.pendingAttachments.push({
            name: fileData.name,
            path: fileData.full_path || fileData.path,
            size: fileData.size,
            is_text: true,
            content: fileData.content,
          });
          renderAttachments();
        }
        ta.value = ta.value.slice(0, range[0]) + ta.value.slice(range[1]);
        autoResizeComposer();
        updateSendButtonState();
        showToast(`Attached ${fileData.name}`);
      } else {
        showToast((fileData && fileData.error) || "Cannot attach binary/large file");
      }
    }
  }

  function runSlashCommand(cmd) {
    if (cmd === "/new") startNewChatDraft();
    else if (cmd === "/ask") document.querySelector('.mode-btn[data-mode="plan"]').click();
    else if (cmd === "/build") document.querySelector('.mode-btn[data-mode="accept-edits"]').click();
    else if (cmd === "/files") toggleDrawer(true, "files");
    else if (cmd === "/search") toggleDrawer(true, "search");
    else if (cmd === "/diff") toggleDrawer(true, "changes");
    else if (cmd === "/terminal") toggleDrawer(true, "terminal");
    else if (cmd === "/preview") toggleDrawer(true, "preview");
    else if (cmd === "/stats") $("btn-stats").click();
    else if (cmd === "/settings") openSettingsModal();
    else if (cmd === "/export") exportActiveChat();
  }

  // --- Data Loading ---
  async function loadBootstrap() {
    try {
      const data = await api().bootstrap();
      state.settings = data.settings || {};
      state.prompts = data.prompts || [];
      state.chats = data.chats || [];
      state.auth = data.auth || { signed_in: false, cli_found: false };
      state.models = data.models || [];
      state.providers = data.providers || DEFAULT_PROVIDERS;
      state.provider = state.settings.default_provider || "agy";
      state.usage = data.usage || [];
      state.clis = data.clis || [];
      renderProvidersAndModels();
      renderActivePromptLabel();
      renderWorkspaceBadge();
      renderChatList();
      renderMessages();
      updateSendButtonState();
      refreshLiveStatus();
    } catch (e) {
      console.error(e);
      setStatus("Failed to load app state");
    }
  }

  async function refreshLiveStatus() {
    try {
      const live = await api().refresh_status();
      state.auth = live.auth || state.auth;
      if (live.models && live.models.length) state.models = live.models;
      if (live.providers) state.providers = live.providers;
      if (live.clis) state.clis = live.clis;
      renderProvidersAndModels();
      setStatus(state.provider === "agy" && !state.auth.signed_in ? "Sign in with Google or pick Codex/Claude" : "Ready");
    } catch (e) {
      setStatus("Ready");
    }
  }

  async function openChat(chatId) {
    if (state.streaming && state.streaming.chatId !== chatId) {
      showToast("Wait for or stop the active reply first.");
      return;
    }
    const res = await api().open_chat(chatId);
    if (!res || !res.chat) return;
    state.activeChatId = res.chat.id;
    state.activeChat = res.chat;
    state.provider = res.chat.provider || "agy";
    state.messages = res.messages || [];
    renderChatList();
    renderProvidersAndModels();
    renderActivePromptLabel();
    renderWorkspaceBadge();
    renderMessages();
  }

  function startNewChatDraft() {
    if (state.streaming) { showToast("Stop the active reply first."); return; }
    state.activeChatId = null;
    state.activeChat = null;
    state.messages = [];
    renderChatList();
    renderProvidersAndModels();
    renderActivePromptLabel();
    renderWorkspaceBadge();
    renderMessages();
    $("composer-input").focus();
  }

  async function exportActiveChat() {
    if (!state.activeChatId) { showToast("Open a chat first."); return; }
    const res = await api().export_chat_markdown(state.activeChatId);
    if (res && res.ok) showToast("Exported chat as Markdown");
    else if (res && res.error) showToast(res.error);
  }

  async function sendMessage(opts = {}) {
    const input = $("composer-input");
    const isRetry = Boolean(opts.retry_only);
    const text = isRetry ? String(opts.content || "") : input.value.trim();
    if (!text && !state.pendingAttachments.length) return;
    if (state.streaming) return;

    const provider = $("provider-select").value || state.provider || "agy";
    if (provider === "agy" && !state.auth.signed_in) {
      showToast("Sign in with Google first, or switch to Codex/Claude.");
      return;
    }

    const attachments = isRetry ? (opts.attachments || []) : state.pendingAttachments.slice();
    const model = $("model-select").value || (provider === "agy" ? "gemini-4-hydrogen-medium" : "default");
    const effort = $("effort-select").value || "medium";
    const mode = $("mode-select").value || "plan";

    if (!isRetry) {
      input.value = "";
      autoResizeComposer();
      state.pendingAttachments = [];
      renderAttachments();
      hideAutocomplete();
    }

    try {
      const started = await api().send_message({
        chat_id: state.activeChatId,
        content: text,
        attachments,
        provider,
        model,
        effort,
        mode,
        retry_only: isRetry,
      });
      if (started.error) { showToast(started.error); setStatus(started.error); return; }

      state.activeChat = started.chat;
      state.activeChatId = started.chat.id;
      renderWorkspaceBadge();
      if (started.user_message) {
        state.messages.push(started.user_message);
        $("messages").appendChild(createMessageNode(started.user_message));
      }
      state.chats = await api().list_chats(state.searchQuery);
      renderChatList();
      $("empty-state").hidden = true;

      const modelLabel = $("model-select").options[$("model-select").selectedIndex]?.textContent || model;
      const placeholder = { id: started.assistant_msg_id, role: "assistant", content: "", activities: [], meta: { model_label: modelLabel } };
      const node = createMessageNode(placeholder);
      const elBody = node.querySelector(".msg-body");
      elBody.classList.add("cursor-blink");
      const elDot = node.querySelector(".msg-assistant-badge");
      if (elDot) elDot.classList.add("streaming");
      const elMeta = node.querySelector(".msg-meta");
      if (elMeta) elMeta.remove();
      $("messages").appendChild(node);

      state.streaming = {
        chatId: started.chat.id,
        msgId: started.assistant_msg_id,
        text: "",
        activities: [],
        node,
        elBody,
        elActivities: node.querySelector(".msg-activities"),
        elDot,
        modelLabel,
      };
      setStreamingUI(true);
      scrollToBottom(true);
    } catch (e) {
      showToast("Failed to send message.");
      console.error(e);
    }
  }

  // --- Events from Python ---
  window.__aphelionEvent = function (ev) {
    if (!ev || !ev.type) return;

    if (ev.type === "auth_changed") {
      state.auth = ev.auth || state.auth;
      renderAuth();
      if (state.auth.signed_in) { showToast(`Signed in as ${state.auth.email || "Google user"}`); refreshLiveStatus(); }
      else { state.usage = []; renderAuth(); showToast("Signed out"); }
      return;
    }
    if (ev.type === "models_updated" && Array.isArray(ev.models) && ev.models.length) {
      state.models = ev.models;
      renderProvidersAndModels();
      return;
    }
    if (ev.type === "usage_updated" && Array.isArray(ev.usage)) {
      state.usage = ev.usage;
      renderAuth();
      return;
    }
    if (ev.type === "term_chunk") {
      appendTerm(ev.text || "");
      return;
    }
    if (ev.type === "term_done") {
      $("btn-term-run").hidden = false;
      $("btn-term-stop").hidden = true;
      const code = Number(ev.exit_code || 0);
      appendTerm(`\n[exited with code ${code}]\n`);
      if (code !== 0) {
        state.termLastError = { command: ev.command, exit_code: code, output: state.termOutput.slice(-3000) };
        $("term-exit-label").textContent = `Exit code ${code}`;
        $("term-fix-bar").hidden = false;
      }
      if (state.drawerTab === "changes") loadGitChanges();
      return;
    }

    const st = state.streaming;
    if (!st || (ev.msg_id && ev.msg_id !== st.msgId)) return;

    if (ev.type === "delta") {
      st.text += ev.text || "";
      st.elBody.innerHTML = renderMarkdown(st.text);
      scrollToBottom(false);
      return;
    }
    if (ev.type === "activity") {
      const idx = st.activities.findIndex((a) => a.key === ev.key);
      const item = { key: ev.key, label: ev.label, state: ev.state };
      if (idx >= 0) st.activities[idx] = item; else st.activities.push(item);
      st.elActivities.hidden = false;
      st.elActivities.innerHTML = buildActivitiesHtml(st.activities);
      scrollToBottom(false);
      return;
    }
    if (ev.type === "done") {
      st.elBody.classList.remove("cursor-blink");
      if (st.elDot) st.elDot.classList.remove("streaming");
      const finalMsg = ev.message || { id: st.msgId, role: "assistant", content: st.text, activities: st.activities, meta: { model_label: st.modelLabel } };
      if (ev.agy_conversation_id && state.activeChat) state.activeChat.agy_conversation_id = ev.agy_conversation_id;
      if (finalMsg.meta && finalMsg.meta.error && !finalMsg.content) {
        st.elBody.remove();
        const err = document.createElement("div");
        err.className = "msg-error";
        err.textContent = finalMsg.meta.error;
        st.node.appendChild(err);
      } else {
        st.elBody.innerHTML = renderMarkdown(finalMsg.content);
        if (finalMsg.meta && finalMsg.meta.error) {
          const err = document.createElement("div");
          err.className = "msg-error";
          err.textContent = finalMsg.meta.error;
          st.node.appendChild(err);
        }
      }
      st.node.insertAdjacentHTML("beforeend", buildMetaHtml(finalMsg));
      state.messages.push(finalMsg);
      state.streaming = null;
      setStreamingUI(false);
      scrollToBottom(false);
      // Auto-refresh git changes count when Build mode finishes a turn
      if ($("mode-select").value !== "plan" && state.settings.workspace_dir) loadGitChanges().catch(() => {});
      if (state.provider === "agy") {
        api().get_usage().then((u) => { if (Array.isArray(u)) { state.usage = u; renderAuth(); } }).catch(() => {});
      }
    }
  };

  // --- Modals ---
  function renderPromptList() {
    $("prompt-list").innerHTML = state.prompts
      .map((p) => `<button type="button" class="prompt-item ${p.id === state.selectedPromptId ? "active" : ""}" data-pid="${escapeHtml(p.id)}">${escapeHtml(p.name)}</button>`)
      .join("");
  }

  function loadPromptIntoEditor(pid) {
    state.selectedPromptId = pid;
    const p = state.prompts.find((x) => x.id === pid);
    $("prompt-name-input").value = p ? p.name : "";
    $("prompt-content-input").value = p ? (p.content || "") : "";
    $("btn-delete-prompt").hidden = !p || Boolean(p.is_builtin);
    renderPromptList();
  }

  function openPromptModal() {
    const currentId = (state.activeChat && state.activeChat.prompt_id) || state.settings.default_prompt_id || (state.prompts[0] && state.prompts[0].id);
    loadPromptIntoEditor(currentId);
    $("prompt-modal").hidden = false;
  }

  function renderDiscordBadge(status) {
    const badge = $("discord-status-badge");
    if (!badge || !status) return;
    badge.textContent = status.status || "Off";
    badge.className = "badge " + (status.connected ? "ok" : "off");
  }

  async function openSettingsModal() {
    $("setting-workspace").value = state.settings.workspace_dir || "";
    $("setting-send-enter").checked = state.settings.send_on_enter !== "false";
    $("setting-show-usage").checked = state.settings.show_usage_stats !== "false";
    $("setting-discord-enabled").checked = state.settings.discord_rpc_enabled !== "false";
    $("setting-discord-title").checked = state.settings.discord_share_title === "true";
    $("setting-discord-id").value = state.settings.discord_client_id || "";
    $("cli-list").innerHTML = (state.clis || [])
      .map((c) => `<div class="cli-row"><span>${escapeHtml(c.name)}</span><span class="badge ${c.found ? "ok" : "off"}">${c.found ? "Installed" : "Missing"}</span></div>`)
      .join("");
    try { renderDiscordBadge(await api().get_discord_status()); } catch (e) {}
    $("settings-modal").hidden = false;
  }

  function closeModal(id) { $(id).hidden = true; }

  // --- Wire Events ---
  function wireEvents() {
    $("btn-new-chat").addEventListener("click", startNewChatDraft);
    $("btn-export-chat").addEventListener("click", exportActiveChat);
    $("btn-toggle-sidebar").addEventListener("click", () => $("sidebar").classList.toggle("collapsed"));
    $("btn-toggle-sidebar-rail").addEventListener("click", () => $("sidebar").classList.add("collapsed"));
    $("btn-toggle-drawer").addEventListener("click", () => toggleDrawer());
    $("btn-close-drawer").addEventListener("click", () => toggleDrawer(false));
    $("btn-ws-refresh").addEventListener("click", refreshWorkspaceTab);

    document.querySelectorAll(".drawer-tab").forEach((t) => t.addEventListener("click", () => switchDrawerTab(t.dataset.tab)));

    // Resizable split drawer
    const resizer = $("drawer-resizer");
    let dragging = false;
    resizer.addEventListener("mousedown", (e) => { dragging = true; resizer.classList.add("dragging"); e.preventDefault(); });
    document.addEventListener("mousemove", (e) => {
      if (!dragging) return;
      const w = Math.max(280, Math.min(window.innerWidth * 0.58, window.innerWidth - e.clientX));
      $("ws-drawer").style.width = `${w}px`;
    });
    document.addEventListener("mouseup", () => { if (dragging) { dragging = false; resizer.classList.remove("dragging"); } });

    // Workspace Files tab
    $("ws-file-search").addEventListener("input", (e) => loadWorkspaceFiles(e.target.value));
    $("btn-open-explorer").addEventListener("click", () => api().ws_open_explorer());
    $("ws-file-list").addEventListener("click", (e) => {
      const row = e.target.closest(".ws-file-row");
      if (row) openWorkspaceFilePreview(row.dataset.path);
    });
    $("btn-preview-close").addEventListener("click", () => { $("ws-file-preview").hidden = true; state.wsPreviewFile = null; });
    $("btn-preview-attach").addEventListener("click", () => {
      const f = state.wsPreviewFile;
      if (!f || f.binary || f.too_large) return;
      if (!state.pendingAttachments.some((a) => a.path === (f.full_path || f.path))) {
        state.pendingAttachments.push({ name: f.name, path: f.full_path || f.path, size: f.size, is_text: true, content: f.content });
        renderAttachments();
        updateSendButtonState();
        showToast(`Attached ${f.name}`);
      }
    });

    // Git Changes tab
    $("git-changes-list").addEventListener("click", async (e) => {
      const btn = e.target.closest("button[data-git]");
      if (btn) {
        e.stopPropagation();
        const res = await api().ws_git_action(btn.dataset.git, btn.dataset.path);
        if (res && res.error) showToast(res.error);
        else { showToast(`Done: ${btn.dataset.git}`); loadGitChanges(); }
        return;
      }
      const row = e.target.closest(".change-row");
      if (row) showDiffFor(row.dataset.path, row.dataset.staged === "1");
    });
    $("btn-review-diff").addEventListener("click", async () => {
      const res = await api().ws_git_diff("", false);
      const diff = (res && res.diff) || "";
      if (!diff.trim()) { showToast("No unstaged git diff to review."); return; }
      $("composer-input").value = `Review these git changes for bugs, edge cases, and cleaner code:\n\n\`\`\`diff\n${diff.slice(0, 12000)}\n\`\`\``;
      autoResizeComposer();
      updateSendButtonState();
      $("composer-input").focus();
    });

    // Terminal tab
    document.querySelectorAll(".quick-chip").forEach((b) => b.addEventListener("click", () => runTermCommand(b.dataset.cmd)));
    $("btn-term-run").addEventListener("click", () => { const cmd = $("term-input").value; $("term-input").value = ""; runTermCommand(cmd); });
    $("btn-term-stop").addEventListener("click", () => api().ws_stop_terminal());
    $("btn-term-clear").addEventListener("click", () => { state.termOutput = ""; $("term-output").textContent = ""; $("term-fix-bar").hidden = true; });
    $("btn-term-fix").addEventListener("click", () => {
      if (!state.termLastError) return;
      const e = state.termLastError;
      $("composer-input").value = `This command failed (exit code ${e.exit_code}): \`${e.command}\`\n\nOutput:\n\`\`\`\n${e.output}\n\`\`\`\n\nExplain the root cause and give the exact fix.`;
      autoResizeComposer();
      updateSendButtonState();
      $("composer-input").focus();
    });
    $("term-input").addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); const cmd = e.target.value; e.target.value = ""; runTermCommand(cmd); }
      else if (e.key === "ArrowUp" && state.termHistory.length) {
        state.termHistIdx = Math.min(state.termHistory.length - 1, state.termHistIdx + 1);
        e.target.value = state.termHistory[state.termHistIdx];
      } else if (e.key === "ArrowDown") {
        state.termHistIdx = Math.max(-1, state.termHistIdx - 1);
        e.target.value = state.termHistIdx >= 0 ? state.termHistory[state.termHistIdx] : "";
      }
    });

    // Scroll to bottom
    $("chat-scroll").addEventListener("scroll", () => {
      const s = $("chat-scroll");
      $("btn-scroll-bottom").hidden = (s.scrollHeight - s.scrollTop - s.clientHeight) < 180;
    });
    $("btn-scroll-bottom").addEventListener("click", () => scrollToBottom(true));

    // Sidebar search & chat list actions
    $("search-input").addEventListener("input", async (e) => {
      state.searchQuery = e.target.value;
      state.chats = await api().list_chats(state.searchQuery);
      renderChatList();
    });
    $("chat-list").addEventListener("click", async (e) => {
      const btn = e.target.closest("button[data-action]");
      if (btn) {
        e.stopPropagation();
        const cid = btn.dataset.id;
        if (btn.dataset.action === "delete") {
          await api().delete_chat(cid);
          state.chats = await api().list_chats(state.searchQuery);
          if (state.activeChatId === cid) startNewChatDraft(); else renderChatList();
          showToast("Chat deleted");
        } else if (btn.dataset.action === "pin") {
          await api().toggle_pin_chat(cid);
          state.chats = await api().list_chats(state.searchQuery);
          renderChatList();
        } else if (btn.dataset.action === "rename") {
          const chat = state.chats.find((c) => c.id === cid);
          state.renameChatId = cid;
          $("rename-input").value = chat ? chat.title : "";
          $("rename-modal").hidden = false;
          setTimeout(() => { $("rename-input").focus(); $("rename-input").select(); }, 20);
        }
        return;
      }
      const item = e.target.closest(".chat-item");
      if (item) openChat(item.dataset.id);
    });

    // Provider, Model, Effort sync
    const EFFORT_RE = /-(low|medium|high|xhigh)$/;
    $("provider-select").addEventListener("change", async (e) => {
      const prov = e.target.value;
      state.provider = prov;
      state.settings.default_provider = prov;
      await api().update_settings({ default_provider: prov });
      renderProvidersAndModels();
    });
    $("model-select").addEventListener("change", async (e) => {
      const val = e.target.value;
      const updates = {};
      const chatUpdates = { model: val };
      if (state.provider === "agy") {
        state.settings.default_model = val;
        updates.default_model = val;
        const m = val.match(EFFORT_RE);
        if (m) {
          $("effort-select").value = m[1];
          state.settings.default_effort = m[1];
          updates.default_effort = m[1];
          chatUpdates.effort = m[1];
        }
      }
      if (Object.keys(updates).length) await api().update_settings(updates);
      if (state.activeChatId) await api().update_chat_options(state.activeChatId, chatUpdates);
    });
    $("effort-select").addEventListener("change", async (e) => {
      const eff = e.target.value;
      state.settings.default_effort = eff;
      const updates = { default_effort: eff };
      const chatUpdates = { effort: eff };
      if (state.provider === "agy") {
        const curModel = $("model-select").value || "";
        if (EFFORT_RE.test(curModel)) {
          const candidate = curModel.replace(EFFORT_RE, `-${eff}`);
          if (Array.from($("model-select").options).some((o) => o.value === candidate)) {
            $("model-select").value = candidate;
            state.settings.default_model = candidate;
            updates.default_model = candidate;
            chatUpdates.model = candidate;
          }
        }
      }
      await api().update_settings(updates);
      if (state.activeChatId) await api().update_chat_options(state.activeChatId, chatUpdates);
      renderModelPicker();
    });
    // Mode toggle & folder pill
    document.querySelectorAll(".mode-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const mode = btn.dataset.mode;
        $("mode-select").value = mode;
        document.querySelectorAll(".mode-btn").forEach((b) => b.classList.toggle("active", b === btn));
        state.settings.default_mode = mode;
        await api().update_settings({ default_mode: mode });
        if (state.activeChatId) await api().update_chat_options(state.activeChatId, { mode });
        showToast(mode === "plan" ? "Ask mode (won't edit files)" : "Build mode (can edit project files)");
      });
    });
    $("btn-top-folder").addEventListener("click", async () => {
      const dir = await api().pick_folder();
      if (dir) {
        state.settings = await api().update_settings({ workspace_dir: dir });
        renderWorkspaceBadge();
        toggleDrawer(true, "files");
        showToast("Project folder selected");
      }
    });

    // Auth controls
    const handleAuthAction = async () => {
      if (!state.auth.cli_found) { refreshLiveStatus(); return; }
      if (state.auth.signed_in) await api().logout();
      else { setStatus("Opening Google sign-in in your browser..."); await api().login(); }
    };
    $("btn-auth-action").addEventListener("click", handleAuthAction);
    $("btn-banner-signin").addEventListener("click", handleAuthAction);
    $("btn-refresh").addEventListener("click", refreshLiveStatus);

    // Starter pills
    document.querySelectorAll(".starter-pill").forEach((card) => {
      card.addEventListener("click", () => {
        $("composer-input").value = card.dataset.prompt || "";
        autoResizeComposer();
        updateSendButtonState();
        $("composer-input").focus();
      });
    });

    // Composer input & autocomplete
    const input = $("composer-input");
    input.addEventListener("input", () => {
      autoResizeComposer();
      updateSendButtonState();
      updateAutocomplete();
    });
    input.addEventListener("keydown", (e) => {
      if (state.acItems.length && !$("autocomplete-menu").hidden) {
        if (e.key === "ArrowDown") { e.preventDefault(); state.acIndex = (state.acIndex + 1) % state.acItems.length; renderAutocomplete(); return; }
        if (e.key === "ArrowUp") { e.preventDefault(); state.acIndex = (state.acIndex - 1 + state.acItems.length) % state.acItems.length; renderAutocomplete(); return; }
        if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); acceptAutocomplete(state.acItems[state.acIndex]); return; }
        if (e.key === "Escape") { e.preventDefault(); hideAutocomplete(); return; }
      }
      const sendOnEnter = state.settings.send_on_enter !== "false";
      if (e.key === "Enter" && !e.shiftKey && sendOnEnter) { e.preventDefault(); sendMessage(); }
      else if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !sendOnEnter) { e.preventDefault(); sendMessage(); }
    });
    $("autocomplete-menu").addEventListener("click", (e) => {
      const btn = e.target.closest(".ac-item");
      if (btn) acceptAutocomplete(state.acItems[Number(btn.dataset.idx)]);
    });

    $("btn-send").addEventListener("click", () => sendMessage());
    $("btn-stop").addEventListener("click", async () => { await api().stop_stream(); setStatus("Stopping..."); });

    // Attachments & drag-drop
    $("btn-attach").addEventListener("click", async () => {
      const picked = await api().pick_files();
      if (picked && picked.length) {
        for (const f of picked) if (!state.pendingAttachments.some((x) => x.path === f.path)) state.pendingAttachments.push(f);
        renderAttachments();
        updateSendButtonState();
      }
    });
    $("attachment-strip").addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-remove-idx]");
      if (btn) { state.pendingAttachments.splice(Number(btn.dataset.removeIdx), 1); renderAttachments(); updateSendButtonState(); }
    });

    const shell = $("composer-shell");
    const overlay = $("drop-overlay");
    shell.addEventListener("dragover", (e) => { e.preventDefault(); shell.classList.add("dragover"); overlay.hidden = false; });
    shell.addEventListener("dragleave", () => { shell.classList.remove("dragover"); overlay.hidden = true; });
    shell.addEventListener("drop", async (e) => {
      e.preventDefault();
      shell.classList.remove("dragover");
      overlay.hidden = true;
      for (const f of Array.from(e.dataTransfer.files || [])) {
        if (f.size > 400 * 1024) { showToast(`${f.name} is over 400 KB; use + button.`); continue; }
        const text = await f.text().catch(() => "");
        state.pendingAttachments.push({ name: f.name, path: f.path || f.name, size: f.size, content: text, is_text: true });
      }
      renderAttachments();
      updateSendButtonState();
    });

    // Message actions (Copy, Save code, Retry, Edit & resend)
    $("messages").addEventListener("click", async (e) => {
      const copyCodeBtn = e.target.closest(".copy-only-btn");
      if (copyCodeBtn) {
        const block = copyCodeBtn.closest(".code-block");
        await navigator.clipboard.writeText(block.dataset.code || "");
        copyCodeBtn.textContent = "Copied";
        setTimeout(() => { copyCodeBtn.textContent = "Copy"; }, 1400);
        return;
      }
      const saveCodeBtn = e.target.closest(".save-code-btn");
      if (saveCodeBtn) {
        if (!state.settings.workspace_dir) { showToast("Select a project folder first."); return; }
        const block = saveCodeBtn.closest(".code-block");
        state.pendingSaveCode = block.dataset.code || "";
        const ext = (block.dataset.lang || "txt").replace(/[^a-zA-Z0-9]/g, "") || "txt";
        $("save-file-input").value = `snippet.${ext}`;
        $("save-file-modal").hidden = false;
        setTimeout(() => { $("save-file-input").focus(); $("save-file-input").select(); }, 20);
        return;
      }
      const copyMsgBtn = e.target.closest(".copy-msg-btn");
      if (copyMsgBtn) {
        const msg = state.messages.find((m) => m.id === copyMsgBtn.closest(".msg").dataset.msgId);
        if (msg) {
          await navigator.clipboard.writeText(msg.content || "");
          copyMsgBtn.textContent = "Copied";
          setTimeout(() => { copyMsgBtn.textContent = "Copy"; }, 1400);
        }
        return;
      }
      const retryBtn = e.target.closest(".retry-msg-btn");
      if (retryBtn) {
        if (state.streaming || !state.activeChatId) return;
        const msgId = retryBtn.closest(".msg").dataset.msgId;
        const idx = state.messages.findIndex((m) => m.id === msgId);
        if (idx < 1) return;
        const prevUser = [...state.messages.slice(0, idx)].reverse().find((m) => m.role === "user");
        if (!prevUser) return;
        const res = await api().truncate_chat_from(state.activeChatId, msgId, true);
        state.activeChat = res.chat;
        state.messages = res.messages || [];
        renderMessages();
        await sendMessage({ retry_only: true, content: prevUser.content, attachments: prevUser.attachments || [] });
        return;
      }
      const editBtn = e.target.closest(".edit-user-btn");
      if (editBtn) {
        if (state.streaming || !state.activeChatId) return;
        const msgId = editBtn.closest(".msg").dataset.msgId;
        const msg = state.messages.find((m) => m.id === msgId);
        if (!msg) return;
        const res = await api().truncate_chat_from(state.activeChatId, msgId, true);
        state.activeChat = res.chat;
        state.messages = res.messages || [];
        renderMessages();
        $("composer-input").value = msg.content;
        autoResizeComposer();
        updateSendButtonState();
        $("composer-input").focus();
      }
    });

    // Save code snippet modal
    $("btn-confirm-save-file").addEventListener("click", async () => {
      const rel = $("save-file-input").value.trim();
      if (!rel) return;
      const res = await api().ws_write_file(rel, state.pendingSaveCode);
      if (res && res.ok) {
        closeModal("save-file-modal");
        showToast(`Saved ${res.path}`);
        if (state.drawerOpen && state.drawerTab === "files") loadWorkspaceFiles($("ws-file-search").value || "");
      } else {
        showToast((res && res.error) || "Failed to save file");
      }
    });

    // System prompts modal
    $("btn-prompt-modal").addEventListener("click", openPromptModal);
    $("prompt-list").addEventListener("click", (e) => { const item = e.target.closest(".prompt-item"); if (item) loadPromptIntoEditor(item.dataset.pid); });
    $("btn-new-prompt").addEventListener("click", () => loadPromptIntoEditor(null));
    $("btn-save-prompt").addEventListener("click", async () => {
      const name = $("prompt-name-input").value.trim() || "Untitled prompt";
      const saved = await api().save_prompt(name, $("prompt-content-input").value, state.selectedPromptId);
      state.prompts = await api().list_prompts();
      loadPromptIntoEditor(saved.id);
      renderActivePromptLabel();
      showToast("Saved");
    });
    $("btn-delete-prompt").addEventListener("click", async () => {
      if (!state.selectedPromptId) return;
      await api().delete_prompt(state.selectedPromptId);
      state.prompts = await api().list_prompts();
      loadPromptIntoEditor(state.prompts[0] ? state.prompts[0].id : null);
      renderActivePromptLabel();
      showToast("Deleted");
    });
    $("btn-apply-prompt").addEventListener("click", async () => {
      const name = $("prompt-name-input").value.trim() || "Custom prompt";
      const saved = await api().save_prompt(name, $("prompt-content-input").value, state.selectedPromptId);
      state.prompts = await api().list_prompts();
      state.settings.default_prompt_id = saved.id;
      await api().update_settings({ default_prompt_id: saved.id });
      if (state.activeChatId) {
        await api().update_chat_options(state.activeChatId, { prompt_id: saved.id, system_prompt: saved.content });
        if (state.activeChat) { state.activeChat.prompt_id = saved.id; state.activeChat.system_prompt = saved.content; }
      }
      renderActivePromptLabel();
      closeModal("prompt-modal");
      showToast(`Using "${saved.name}"`);
    });

    // Settings modal
    $("btn-settings").addEventListener("click", openSettingsModal);
    $("btn-discord-portal").addEventListener("click", () => api().open_url("https://discord.com/developers/applications"));
    $("btn-discord-test").addEventListener("click", async () => {
      const enabled = $("setting-discord-enabled").checked;
      const cid = $("setting-discord-id").value.trim();
      state.settings.discord_rpc_enabled = enabled ? "true" : "false";
      state.settings.discord_client_id = cid;
      const st = await api().test_discord_rpc(enabled, cid);
      renderDiscordBadge(st);
      showToast(st.connected ? "Connected to Discord!" : (st.status || "Not connected"));
    });
    $("btn-pick-workspace").addEventListener("click", async () => { const dir = await api().pick_folder(); if (dir) $("setting-workspace").value = dir; });
    $("btn-clear-workspace").addEventListener("click", () => { $("setting-workspace").value = ""; });
    $("btn-save-settings").addEventListener("click", async () => {
      const updates = {
        workspace_dir: $("setting-workspace").value,
        send_on_enter: $("setting-send-enter").checked ? "true" : "false",
        show_usage_stats: $("setting-show-usage").checked ? "true" : "false",
        discord_rpc_enabled: $("setting-discord-enabled").checked ? "true" : "false",
        discord_share_title: $("setting-discord-title").checked ? "true" : "false",
        discord_client_id: $("setting-discord-id").value.trim(),
      };
      state.settings = await api().update_settings(updates);
      renderWorkspaceBadge();
      if (state.drawerOpen) refreshWorkspaceTab();
      closeModal("settings-modal");
      showToast("Settings saved");
    });

    // Rename modal
    const confirmRename = async () => {
      const cid = state.renameChatId;
      const next = $("rename-input").value.trim();
      if (!cid || !next) return;
      await api().rename_chat(cid, next);
      state.chats = await api().list_chats(state.searchQuery);
      if (state.activeChat && state.activeChat.id === cid) state.activeChat.title = next;
      renderWorkspaceBadge();
      renderChatList();
      closeModal("rename-modal");
      showToast("Chat renamed");
    };
    $("btn-confirm-rename").addEventListener("click", confirmRename);
    $("rename-input").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); confirmRename(); } });

    // Close modals
    document.querySelectorAll("[data-close]").forEach((btn) => btn.addEventListener("click", () => closeModal(btn.dataset.close)));
    document.querySelectorAll(".modal-backdrop").forEach((bd) => bd.addEventListener("click", (e) => { if (e.target === bd) bd.hidden = true; }));

    // Unified Model & Provider Popover events
    $("btn-model-picker").addEventListener("click", (e) => {
      e.stopPropagation();
      setModelPopoverOpen($("model-popover").hidden);
    });
    $("mp-tabs").addEventListener("click", async (e) => {
      const tab = e.target.closest(".mp-tab");
      if (!tab || tab.disabled) return;
      const prov = tab.dataset.prov;
      state.provider = prov;
      state.settings.default_provider = prov;
      $("provider-select").value = prov;
      await api().update_settings({ default_provider: prov });
      renderProvidersAndModels();
    });
    $("mp-list").addEventListener("click", async (e) => {
      const item = e.target.closest(".mp-item");
      if (!item) return;
      if (item.dataset.family && state.provider === "agy") {
        const eff = ($("effort-select").value || "medium").toLowerCase();
        const candidate = `${item.dataset.prefix}-${eff}`;
        const list = state.models && state.models.length ? state.models : FALLBACK_AGY_MODELS;
        const match = list.find((m) => m.id === candidate) || list.find((m) => m.id.startsWith(item.dataset.prefix));
        if (match) {
          $("model-select").value = match.id;
          $("model-select").dispatchEvent(new Event("change"));
          renderModelPicker();
        }
      } else if (item.dataset.model) {
        $("model-select").value = item.dataset.model;
        $("model-select").dispatchEvent(new Event("change"));
        renderModelPicker();
      }
      setModelPopoverOpen(false);
    });
    $("mp-effort-bar").addEventListener("click", (e) => {
      const btn = e.target.closest(".mp-effort-btn");
      if (!btn) return;
      const eff = btn.dataset.effort;
      $("effort-select").value = eff;
      $("effort-select").dispatchEvent(new Event("change"));
      renderModelPicker();
    });
    document.addEventListener("click", (e) => {
      const picker = $("model-picker");
      if (picker && !$("model-popover").hidden && !picker.contains(e.target)) {
        setModelPopoverOpen(false);
      }
    });

    // Global shortcuts
    document.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "n") { e.preventDefault(); startNewChatDraft(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); $("sidebar").classList.remove("collapsed"); $("search-input").focus(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "e") { e.preventDefault(); toggleDrawer(); }
      else if (e.key === "Escape") {
        if (!$("model-popover").hidden) setModelPopoverOpen(false);
        else if (!$("save-file-modal").hidden) closeModal("save-file-modal");
        else if (!$("rename-modal").hidden) closeModal("rename-modal");
        else if (!$("prompt-modal").hidden) closeModal("prompt-modal");
        else if (!$("settings-modal").hidden) closeModal("settings-modal");
        else if (state.streaming) api().stop_stream();
      }
    });
  }

  function init() {
    wireEvents();
    renderModelPicker();
    updateSendButtonState();
    if (window.pywebview && window.pywebview.api) loadBootstrap();
    else window.addEventListener("pywebviewready", loadBootstrap, { once: true });
  }

  document.addEventListener("DOMContentLoaded", init);
})();

/* Aphelion — lightweight Antigravity-style AI chat workspace frontend */
(function () {
  "use strict";

  const state = {
    chats: [],
    activeChatId: null,
    activeChat: null,
    messages: [],
    prompts: [],
    models: [],
    settings: {},
    auth: { signed_in: false, email: "", method: "", detail: "" },
    usage: [],
    clis: [],
    pendingAttachments: [],
    streaming: null, // { chatId, msgId, text, activities, elBody, elActivities, elDot }
    selectedPromptId: null,
    renameChatId: null,
    searchQuery: "",
  };

  // --- Helpers ---
  const $ = (id) => document.getElementById(id);
  const escapeHtml = (s) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");

  const api = () => window.pywebview && window.pywebview.api;

  let toastTimer = null;
  function showToast(msg, ms = 2600) {
    const el = $("toast");
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, ms);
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
    const nearBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 140;
    if (force || nearBottom) {
      scroller.scrollTop = scroller.scrollHeight;
    }
  }

  function autoResizeComposer() {
    const ta = $("composer-input");
    ta.style.height = "auto";
    ta.style.height = Math.min(ta.scrollHeight, 200) + "px";
  }

  function groupLabel(ts) {
    const d = new Date(ts * 1000);
    const now = new Date();
    const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startYesterday = startToday - 86400000;
    const t = d.getTime();
    if (t >= startToday) return "Today";
    if (t >= startYesterday) return "Yesterday";
    if (now.getTime() - t < 7 * 86400000) return "Previous 7 days";
    return "Earlier";
  }

  // --- Minimal offline syntax highlighter ---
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

  // --- Lightweight safe Markdown renderer ---
  function renderInline(raw) {
    // Extract inline code first so markdown doesn't mutate inside backticks
    const codeSpans = [];
    let s = String(raw).replace(/`([^`\n]+)`/g, (_, code) => {
      const idx = codeSpans.length;
      codeSpans.push(`<code>${escapeHtml(code)}</code>`);
      return `\u0000C${idx}\u0000`;
    });

    s = escapeHtml(s);
    // Links (only http/https/mailto)
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|mailto:[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    // Bold + italic
    s = s.replace(/\*\*\*([^*]+)\*\*\*/g, "<strong><em>$1</em></strong>");
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/__([^_]+)__/g, "<strong>$1</strong>");
    s = s.replace(/\*([^*\n]+)\*/g, "<em>$1</em>");
    s = s.replace(/~~([^~]+)~~/g, "<del>$1</del>");
    // Restore code spans
    s = s.replace(/\u0000C(\d+)\u0000/g, (_, i) => codeSpans[Number(i)] || "");
    return s;
  }

  function renderMarkdown(md) {
    const src = String(md || "").replace(/\r\n/g, "\n");
    const blocks = [];
    // Extract fenced code blocks
    const replaced = src.replace(/```([A-Za-z0-9_+#.-]*)\n?([\s\S]*?)(?:```|$)/g, (_, lang, code) => {
      const idx = blocks.length;
      const safeLang = (lang || "").trim();
      const trimmed = code.replace(/\n$/, "");
      blocks.push(
        `<div class="code-block" data-code="${escapeHtml(trimmed)}">` +
          `<div class="code-head"><span>${escapeHtml(safeLang || "code")}</span>` +
          `<button class="copy-code-btn" type="button">Copy</button></div>` +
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
      if (!line.trim()) {
        i++;
        continue;
      }

      const blockMatch = line.match(/^\u0000B(\d+)\u0000$/);
      if (blockMatch) {
        html.push(blocks[Number(blockMatch[1])] || "");
        i++;
        continue;
      }

      // Headings
      const h = line.match(/^(#{1,4})\s+(.*)$/);
      if (h) {
        const lvl = h[1].length;
        html.push(`<h${lvl}>${renderInline(h[2])}</h${lvl}>`);
        i++;
        continue;
      }

      // Horizontal rule
      if (/^(\*{3,}|-{3,}|_{3,})\s*$/.test(line.trim())) {
        html.push("<hr />");
        i++;
        continue;
      }

      // Blockquote
      if (/^>\s?/.test(line)) {
        const q = [];
        while (i < lines.length && /^>\s?/.test(lines[i])) {
          q.push(renderInline(lines[i].replace(/^>\s?/, "")));
          i++;
        }
        html.push(`<blockquote>${q.join("<br />")}</blockquote>`);
        continue;
      }

      // Table
      if (
        line.includes("|") &&
        i + 1 < lines.length &&
        /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?\s*$/.test(lines[i + 1])
      ) {
        const parseRow = (r) =>
          r.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
        const headers = parseRow(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].includes("|") && lines[i].trim()) {
          rows.push(parseRow(lines[i]));
          i++;
        }
        html.push(
          `<table><thead><tr>${headers.map((c) => `<th>${renderInline(c)}</th>`).join("")}</tr></thead>` +
          `<tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${renderInline(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`
        );
        continue;
      }

      // Unordered list
      if (/^\s*[-*+]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
          items.push(`<li>${renderInline(lines[i].replace(/^\s*[-*+]\s+/, ""))}</li>`);
          i++;
        }
        html.push(`<ul>${items.join("")}</ul>`);
        continue;
      }

      // Ordered list
      if (/^\s*\d+[.)]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
          items.push(`<li>${renderInline(lines[i].replace(/^\s*\d+[.)]\s+/, ""))}</li>`);
          i++;
        }
        html.push(`<ol>${items.join("")}</ol>`);
        continue;
      }

      // Paragraph
      const pLines = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^\u0000B\d+\u0000$/.test(lines[i]) &&
        !/^(#{1,4})\s+/.test(lines[i]) &&
        !/^>\s?/.test(lines[i]) &&
        !/^\s*[-*+]\s+/.test(lines[i]) &&
        !/^\s*\d+[.)]\s+/.test(lines[i])
      ) {
        pLines.push(renderInline(lines[i]));
        i++;
      }
      html.push(`<p>${pLines.join("<br />")}</p>`);
    }

    return html.join("");
  }

  // --- Rendering ---
  function renderAuth() {
    const dot = $("auth-dot");
    const email = $("auth-email");
    const sub = $("auth-sub");
    const actionBtn = $("btn-auth-action");
    const banner = $("auth-banner");
    const quotaEl = $("quota-bars");
    const avatar = $("auth-avatar");

    if (dot) dot.className = "status-dot";
    if (!state.auth.cli_found) {
      if (dot) dot.classList.add("err");
      email.textContent = "CLI missing";
      sub.textContent = "Install agy to sign in";
      actionBtn.textContent = "Retry";
      avatar.textContent = "!";
      banner.hidden = false;
      quotaEl.hidden = true;
      return;
    }

    if (state.auth.signed_in) {
      email.textContent = state.auth.email || "Google connected";
      sub.textContent = "Connected";
      actionBtn.textContent = "Sign out";
      const ch = (state.auth.email || "G").trim().charAt(0).toUpperCase();
      avatar.textContent = ch || "G";
      banner.hidden = true;
    } else {
      email.textContent = "Not signed in";
      sub.textContent = "Google account";
      actionBtn.textContent = "Sign in";
      avatar.textContent = "?";
      banner.hidden = false;
    }

    if (state.usage && state.usage.length && state.auth.signed_in) {
      quotaEl.hidden = false;
      quotaEl.innerHTML = state.usage
        .map((q) => {
          const pct = Math.max(0, Math.min(100, Number(q.percent) || 0));
          const cls = pct <= 15 ? "low" : pct <= 35 ? "warn" : "";
          const label = q.window.replace(" Limit Remaining", "").replace(" Limit", "");
          return (
            `<div class="quota-row">` +
              `<div class="quota-label"><span>${escapeHtml(label)}</span><span>${pct}% left</span></div>` +
              `<div class="quota-track"><div class="quota-fill ${cls}" style="width:${pct}%"></div></div>` +
            `</div>`
          );
        })
        .join("");
    } else {
      quotaEl.hidden = true;
    }
  }

  function renderModels() {
    const sel = $("model-select");
    const current = (state.activeChat && state.activeChat.model) || state.settings.default_model || "";
    const list = state.models && state.models.length
      ? state.models
      : [
          { id: "gemini-4-hydrogen-low", name: "Gemini Hydrogen (Low)" },
          { id: "gemini-4-hydrogen-medium", name: "Gemini Hydrogen (Medium)" },
          { id: "gemini-4-hydrogen-high", name: "Gemini Hydrogen (High)" },
          { id: "gemini-4-hydrogen-xhigh", name: "Gemini Hydrogen (XHigh)" },
          { id: "gemini-helium-low", name: "Gemini Helium (Low)" },
          { id: "gemini-helium-medium", name: "Gemini Helium (Medium)" },
          { id: "gemini-helium-high", name: "Gemini Helium (High)" },
          { id: "gemini-helium-xhigh", name: "Gemini Helium (XHigh)" },
        ];
    sel.innerHTML = list
      .map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.name)}</option>`)
      .join("");
    if (list.some((m) => m.id === current)) {
      sel.value = current;
    } else if (list.length) {
      sel.value = list[0].id;
    }

    $("effort-select").value = (state.activeChat && state.activeChat.effort) || state.settings.default_effort || "medium";
    const activeMode = (state.activeChat && state.activeChat.mode) || state.settings.default_mode || "plan";
    $("mode-select").value = activeMode;
    document.querySelectorAll(".mode-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.mode === activeMode || (activeMode === "auto" && btn.dataset.mode === "accept-edits"));
    });
  }

  function renderActivePromptLabel() {
    const pid = (state.activeChat && state.activeChat.prompt_id) || state.settings.default_prompt_id;
    const found = state.prompts.find((p) => p.id === pid);
    const label = found ? found.name : "Custom";
    const topEl = $("active-prompt-label");
    if (topEl) topEl.textContent = label;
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
      badge.hidden = false;
    } else {
      badge.textContent = "Select folder";
      badge.title = "Choose a project folder on your PC";
      badge.hidden = false;
    }
    const heading = $("chat-heading");
    if (heading) {
      heading.textContent = (state.activeChat && state.activeChat.title) || "New chat";
    }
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
        html +=
          `<div class="chat-item ${active}" data-id="${escapeHtml(c.id)}">` +
            `<span class="chat-item-title">${escapeHtml(c.title)}</span>` +
            `<div class="chat-item-actions">` +
              `<button class="mini-btn rename" data-action="rename" data-id="${escapeHtml(c.id)}" title="Rename">✎</button>` +
              `<button class="mini-btn del" data-action="delete" data-id="${escapeHtml(c.id)}" title="Delete">×</button>` +
            `</div>` +
          `</div>`;
      }
    }
    listEl.innerHTML = html;
  }

  function renderAttachments() {
    const strip = $("attachment-strip");
    if (!state.pendingAttachments.length) {
      strip.hidden = true;
      strip.innerHTML = "";
      return;
    }
    strip.hidden = false;
    strip.innerHTML = state.pendingAttachments
      .map(
        (a, idx) =>
          `<div class="attach-pill">` +
            `<span>${escapeHtml(a.name)}</span>` +
            `<span class="size">${escapeHtml(formatBytes(a.size))}</span>` +
            `<button type="button" data-remove-idx="${idx}" aria-label="Remove attachment">×</button>` +
          `</div>`
      )
      .join("");
  }

  function buildActivitiesHtml(activities) {
    if (!activities || !activities.length) return "";
    return activities
      .map((a) => {
        const cls = a.state === "ACTIVE" ? "activity-chip active" : "activity-chip";
        return `<span class="${cls}">${escapeHtml(a.label || a.step_type || "Step")}</span>`;
      })
      .join("");
  }

  function buildMetaHtml(msg) {
    const showUsage = state.settings.show_usage_stats !== "false";
    const parts = [];
    if (showUsage && msg.meta) {
      if (msg.meta.duration_seconds) {
        parts.push(`${Number(msg.meta.duration_seconds).toFixed(1)}s`);
      }
      if (msg.meta.usage && msg.meta.usage.total_tokens) {
        parts.push(`${Number(msg.meta.usage.total_tokens).toLocaleString()} tokens`);
      }
    }
    return (
      `<div class="msg-meta">` +
        (parts.length ? `<span>${escapeHtml(parts.join("  ·  "))}</span>` : "") +
        `<button type="button" class="copy-msg-btn">Copy</button>` +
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
        chips.innerHTML = msg.attachments
          .map((a) => `<span class="msg-attach-chip">${escapeHtml(a.name)}</span>`)
          .join("");
        wrap.appendChild(chips);
      }
      const bubble = document.createElement("div");
      bubble.className = "msg-user-bubble";
      bubble.textContent = msg.content;
      wrap.appendChild(bubble);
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
    if (!state.messages.length && !state.streaming) {
      empty.hidden = false;
      return;
    }
    empty.hidden = true;
    for (const m of state.messages) {
      box.appendChild(createMessageNode(m));
    }
    scrollToBottom(true);
  }

  function setStreamingUI(active) {
    $("btn-stop").hidden = !active;
    $("btn-send").hidden = active;
    $("composer-input").disabled = false;
    setStatus(active ? "Generating response..." : "Ready");
  }

  // --- Data loading ---
  async function loadBootstrap() {
    try {
      const data = await api().bootstrap();
      state.settings = data.settings || {};
      state.prompts = data.prompts || [];
      state.chats = data.chats || [];
      state.auth = data.auth || { signed_in: false, cli_found: false };
      state.models = data.models || [];
      state.usage = data.usage || [];
      state.clis = data.clis || [];
      renderAuth();
      renderModels();
      renderActivePromptLabel();
      renderWorkspaceBadge();
      updateComposerHint();
      updateSendButtonState();
      renderChatList();
      renderMessages();

      // Refresh auth/models/usage asynchronously if CLI exists so startup is instant
      refreshLiveStatus();
    } catch (e) {
      console.error(e);
      setStatus("Failed to load app state");
    }
  }

  async function refreshLiveStatus() {
    try {
      setStatus("Syncing Google auth and models...");
      const live = await api().refresh_status();
      state.auth = live.auth || state.auth;
      if (live.models && live.models.length) state.models = live.models;
      if (live.clis) state.clis = live.clis;
      renderAuth();
      renderModels();
      setStatus(state.auth.signed_in ? "Ready" : "Sign in with Google to chat");
    } catch (e) {
      setStatus("Ready");
    }
  }

  async function openChat(chatId) {
    if (state.streaming && state.streaming.chatId !== chatId) {
      showToast("Wait for or stop the current reply first.");
      return;
    }
    const res = await api().open_chat(chatId);
    if (!res || !res.chat) return;
    state.activeChatId = res.chat.id;
    state.activeChat = res.chat;
    state.messages = res.messages || [];
    renderChatList();
    renderModels();
    renderActivePromptLabel();
    renderWorkspaceBadge();
    renderMessages();
  }

  function startNewChatDraft() {
    if (state.streaming) {
      showToast("Stop the active reply first.");
      return;
    }
    state.activeChatId = null;
    state.activeChat = null;
    state.messages = [];
    renderChatList();
    renderModels();
    renderActivePromptLabel();
    renderWorkspaceBadge();
    renderMessages();
    $("composer-input").focus();
  }

  async function sendMessage() {
    const input = $("composer-input");
    const text = input.value.trim();
    if (!text && !state.pendingAttachments.length) return;
    if (state.streaming) return;
    if (!state.auth.signed_in) {
      showToast("Sign in with Google first.");
      return;
    }

    const attachments = state.pendingAttachments.slice();
    const model = $("model-select").value || state.settings.default_model || "gemini-4-hydrogen-medium";
    const effort = $("effort-select").value;
    const mode = $("mode-select").value;

    input.value = "";
    autoResizeComposer();
    state.pendingAttachments = [];
    renderAttachments();
    updateSendButtonState();

    try {
      const started = await api().send_message({
        chat_id: state.activeChatId,
        content: text,
        attachments,
        model,
        effort,
        mode,
      });
      if (started.error) {
        showToast(started.error);
        setStatus(started.error);
        return;
      }

      state.activeChat = started.chat;
      state.activeChatId = started.chat.id;
      renderWorkspaceBadge();
      state.messages.push(started.user_message);
      state.chats = await api().list_chats(state.searchQuery);
      renderChatList();
      $("empty-state").hidden = true;
      $("messages").appendChild(createMessageNode(started.user_message));

      // Prepare live streaming assistant node
      const modelObj = state.models.find((m) => m.id === model);
      const placeholder = {
        id: started.assistant_msg_id,
        role: "assistant",
        content: "",
        activities: [],
        meta: { model_label: modelObj ? modelObj.name : model },
      };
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
        modelLabel: modelObj ? modelObj.name : model,
      };
      setStreamingUI(true);
      scrollToBottom(true);
    } catch (e) {
      showToast("Failed to send message.");
      console.error(e);
    }
  }

  // Called from Python via evaluate_js
  window.__aphelionEvent = function (ev) {
    if (!ev || !ev.type) return;

    if (ev.type === "auth_changed") {
      state.auth = ev.auth || state.auth;
      renderAuth();
      if (state.auth.signed_in) {
        showToast(`Signed in as ${state.auth.email || "Google user"}`);
        refreshLiveStatus();
      } else {
        state.usage = [];
        renderAuth();
        showToast("Signed out");
      }
      return;
    }

    if (ev.type === "models_updated") {
      if (Array.isArray(ev.models) && ev.models.length) {
        state.models = ev.models;
        renderModels();
      }
      return;
    }

    if (ev.type === "usage_updated") {
      if (Array.isArray(ev.usage)) {
        state.usage = ev.usage;
        renderAuth();
      }
      return;
    }

    if (ev.type === "toast") {
      showToast(ev.message || "");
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
      if (idx >= 0) st.activities[idx] = item;
      else st.activities.push(item);
      st.elActivities.hidden = false;
      st.elActivities.innerHTML = buildActivitiesHtml(st.activities);
      scrollToBottom(false);
      return;
    }

    if (ev.type === "done") {
      st.elBody.classList.remove("cursor-blink");
      if (st.elDot) st.elDot.classList.remove("streaming");
      const finalMsg = ev.message || {
        id: st.msgId,
        role: "assistant",
        content: st.text,
        activities: st.activities,
        meta: { model_label: st.modelLabel },
      };
      if (ev.agy_conversation_id && state.activeChat) {
        state.activeChat.agy_conversation_id = ev.agy_conversation_id;
      }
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
        st.node.insertAdjacentHTML("beforeend", buildMetaHtml(finalMsg));
      }
      state.messages.push(finalMsg);
      state.streaming = null;
      setStreamingUI(false);
      scrollToBottom(false);
      // Quietly refresh quota after a finished turn
      api().get_usage().then((u) => {
        if (Array.isArray(u)) {
          state.usage = u;
          renderAuth();
        }
      }).catch(() => {});
    }
  };

  // --- System Prompts Modal ---
  function renderPromptList() {
    const listEl = $("prompt-list");
    listEl.innerHTML = state.prompts
      .map(
        (p) =>
          `<button type="button" class="prompt-item ${p.id === state.selectedPromptId ? "active" : ""}" data-pid="${escapeHtml(p.id)}">` +
            escapeHtml(p.name) +
          `</button>`
      )
      .join("");
  }

  function loadPromptIntoEditor(pid) {
    state.selectedPromptId = pid;
    const p = state.prompts.find((x) => x.id === pid);
    if (p) {
      $("prompt-name-input").value = p.name;
      $("prompt-content-input").value = p.content || "";
      $("btn-delete-prompt").hidden = Boolean(p.is_builtin);
    } else {
      $("prompt-name-input").value = "";
      $("prompt-content-input").value = "";
      $("btn-delete-prompt").hidden = true;
    }
    renderPromptList();
  }

  function openPromptModal() {
    const currentId = (state.activeChat && state.activeChat.prompt_id) || state.settings.default_prompt_id || (state.prompts[0] && state.prompts[0].id);
    loadPromptIntoEditor(currentId);
    $("prompt-modal").hidden = false;
  }

  // --- Settings Modal ---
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
      .map(
        (c) =>
          `<div class="cli-row"><span>${escapeHtml(c.name)}</span>` +
          `<span class="badge ${c.found ? "ok" : "off"}">${c.found ? "Installed" : "Missing"}</span></div>`
      )
      .join("");
    try {
      const ds = await api().get_discord_status();
      renderDiscordBadge(ds);
    } catch (e) {}
    $("settings-modal").hidden = false;
  }

  function closeModal(id) {
    $(id).hidden = true;
  }

  // --- Event wiring ---
  function updateSendButtonState() {
    const hasText = Boolean($("composer-input").value.trim()) || state.pendingAttachments.length > 0;
    $("btn-send").disabled = !hasText && !state.streaming;
  }

  function updateComposerHint() {
    const hint = $("composer-hint");
    if (!hint) return;
    hint.textContent = state.settings.send_on_enter !== "false"
      ? "Enter to send · Shift+Enter newline"
      : "Ctrl+Enter to send";
  }

  function wireEvents() {
    $("btn-new-chat").addEventListener("click", startNewChatDraft);
    $("btn-toggle-sidebar").addEventListener("click", () => {
      $("sidebar").classList.toggle("collapsed");
    });
    const railToggle = $("btn-toggle-sidebar-rail");
    if (railToggle) {
      railToggle.addEventListener("click", () => {
        $("sidebar").classList.add("collapsed");
      });
    }
    $("chat-scroll").addEventListener("scroll", () => {
      const s = $("chat-scroll");
      const dist = s.scrollHeight - s.scrollTop - s.clientHeight;
      $("btn-scroll-bottom").hidden = dist < 180;
    });
    $("btn-scroll-bottom").addEventListener("click", () => scrollToBottom(true));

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
          if (state.activeChatId === cid) startNewChatDraft();
          else renderChatList();
          showToast("Chat deleted");
        } else if (btn.dataset.action === "rename") {
          const chat = state.chats.find((c) => c.id === cid);
          state.renameChatId = cid;
          $("rename-input").value = chat ? chat.title : "";
          $("rename-modal").hidden = false;
          setTimeout(() => {
            $("rename-input").focus();
            $("rename-input").select();
          }, 20);
        }
        return;
      }
      const item = e.target.closest(".chat-item");
      if (item) openChat(item.dataset.id);
    });

    // Model / effort / mode persistence (keep model suffix & effort dropdown synced)
    const EFFORT_RE = /-(low|medium|high|xhigh)$/;
    $("model-select").addEventListener("change", async (e) => {
      const val = e.target.value;
      state.settings.default_model = val;
      const m = val.match(EFFORT_RE);
      const updates = { default_model: val };
      const chatUpdates = { model: val };
      if (m) {
        $("effort-select").value = m[1];
        state.settings.default_effort = m[1];
        updates.default_effort = m[1];
        chatUpdates.effort = m[1];
      }
      await api().update_settings(updates);
      if (state.activeChatId) {
        await api().update_chat_options(state.activeChatId, chatUpdates);
      }
    });
    $("effort-select").addEventListener("change", async (e) => {
      const eff = e.target.value;
      state.settings.default_effort = eff;
      const updates = { default_effort: eff };
      const chatUpdates = { effort: eff };
      const curModel = $("model-select").value || "";
      if (EFFORT_RE.test(curModel)) {
        const candidate = curModel.replace(EFFORT_RE, `-${eff}`);
        const exists = Array.from($("model-select").options).some((o) => o.value === candidate);
        if (exists) {
          $("model-select").value = candidate;
          state.settings.default_model = candidate;
          updates.default_model = candidate;
          chatUpdates.model = candidate;
        }
      }
      await api().update_settings(updates);
      if (state.activeChatId) {
        await api().update_chat_options(state.activeChatId, chatUpdates);
      }
    });
    $("mode-select").addEventListener("change", async (e) => {
      const val = e.target.value;
      state.settings.default_mode = val;
      await api().update_settings({ default_mode: val });
      if (state.activeChatId) {
        await api().update_chat_options(state.activeChatId, { mode: val });
      }
    });

    // Auth controls
    const handleAuthAction = async () => {
      if (!state.auth.cli_found) {
        refreshLiveStatus();
        return;
      }
      if (state.auth.signed_in) {
        await api().logout();
      } else {
        setStatus("Opening Google sign-in in your browser...");
        await api().login();
      }
    };
    $("btn-auth-action").addEventListener("click", handleAuthAction);
    $("btn-banner-signin").addEventListener("click", handleAuthAction);
    $("btn-refresh").addEventListener("click", refreshLiveStatus);

    // Starter pills & simple Ask/Build toggle
    document.querySelectorAll(".starter-pill").forEach((card) => {
      card.addEventListener("click", () => {
        $("composer-input").value = card.dataset.prompt || "";
        autoResizeComposer();
        updateSendButtonState();
        $("composer-input").focus();
      });
    });
    document.querySelectorAll(".mode-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const mode = btn.dataset.mode;
        $("mode-select").value = mode;
        document.querySelectorAll(".mode-btn").forEach((b) => b.classList.toggle("active", b === btn));
        state.settings.default_mode = mode;
        await api().update_settings({ default_mode: mode });
        if (state.activeChatId) {
          await api().update_chat_options(state.activeChatId, { mode });
        }
        showToast(mode === "plan" ? "Ask mode (won't edit files)" : "Build mode (can edit project files)");
      });
    });
    const topFolderBtn = $("btn-top-folder");
    if (topFolderBtn) {
      topFolderBtn.addEventListener("click", async () => {
        const dir = await api().pick_folder();
        if (dir) {
          state.settings = await api().update_settings({ workspace_dir: dir });
          renderWorkspaceBadge();
          showToast("Project folder selected");
        }
      });
    }

    // Composer input & send/stop
    const input = $("composer-input");
    input.addEventListener("input", () => {
      autoResizeComposer();
      updateSendButtonState();
    });
    input.addEventListener("keydown", (e) => {
      const sendOnEnter = state.settings.send_on_enter !== "false";
      if (e.key === "Enter" && !e.shiftKey && sendOnEnter) {
        e.preventDefault();
        sendMessage();
      } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !sendOnEnter) {
        e.preventDefault();
        sendMessage();
      }
    });
    $("btn-send").addEventListener("click", sendMessage);
    $("btn-stop").addEventListener("click", async () => {
      await api().stop_stream();
      setStatus("Stopping...");
    });

    // File attachments via native dialog
    $("btn-attach").addEventListener("click", async () => {
      const picked = await api().pick_files();
      if (picked && picked.length) {
        for (const f of picked) {
          if (!state.pendingAttachments.some((x) => x.path === f.path)) {
            state.pendingAttachments.push(f);
          }
        }
        renderAttachments();
        updateSendButtonState();
      }
    });

    $("attachment-strip").addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-remove-idx]");
      if (btn) {
        state.pendingAttachments.splice(Number(btn.dataset.removeIdx), 1);
        renderAttachments();
        updateSendButtonState();
      }
    });

    // Drag & drop onto composer (reads text content in browser when native path isn't exposed)
    const shell = $("composer-shell");
    const overlay = $("drop-overlay");
    shell.addEventListener("dragover", (e) => {
      e.preventDefault();
      shell.classList.add("dragover");
      overlay.hidden = false;
    });
    shell.addEventListener("dragleave", () => {
      shell.classList.remove("dragover");
      overlay.hidden = true;
    });
    shell.addEventListener("drop", async (e) => {
      e.preventDefault();
      shell.classList.remove("dragover");
      overlay.hidden = true;
      const files = Array.from(e.dataTransfer.files || []);
      for (const f of files) {
        if (f.size > 400 * 1024) {
          showToast(`${f.name} is over 400 KB; use Attach button.`);
          continue;
        }
        const text = await f.text().catch(() => "");
        state.pendingAttachments.push({
          name: f.name,
          path: f.path || f.name,
          size: f.size,
          content: text,
          is_text: true,
        });
      }
      renderAttachments();
      updateSendButtonState();
    });

    // Copy buttons (code blocks & messages)
    $("messages").addEventListener("click", async (e) => {
      const codeBtn = e.target.closest(".copy-code-btn");
      if (codeBtn) {
        const block = codeBtn.closest(".code-block");
        await navigator.clipboard.writeText(block.dataset.code || "");
        codeBtn.textContent = "Copied";
        setTimeout(() => { codeBtn.textContent = "Copy"; }, 1400);
        return;
      }
      const msgBtn = e.target.closest(".copy-msg-btn");
      if (msgBtn) {
        const article = msgBtn.closest(".msg");
        const msg = state.messages.find((m) => m.id === article.dataset.msgId);
        if (msg) {
          await navigator.clipboard.writeText(msg.content || "");
          msgBtn.textContent = "Copied";
          setTimeout(() => { msgBtn.textContent = "Copy"; }, 1400);
        }
      }
    });

    // System prompts modal
    $("btn-prompt-modal").addEventListener("click", openPromptModal);
    $("prompt-list").addEventListener("click", (e) => {
      const item = e.target.closest(".prompt-item");
      if (item) loadPromptIntoEditor(item.dataset.pid);
    });
    $("btn-new-prompt").addEventListener("click", () => loadPromptIntoEditor(null));
    $("btn-save-prompt").addEventListener("click", async () => {
      const name = $("prompt-name-input").value.trim() || "Untitled prompt";
      const content = $("prompt-content-input").value;
      const saved = await api().save_prompt(name, content, state.selectedPromptId);
      state.prompts = await api().list_prompts();
      loadPromptIntoEditor(saved.id);
      renderActivePromptLabel();
      showToast("Prompt saved");
    });
    $("btn-delete-prompt").addEventListener("click", async () => {
      if (!state.selectedPromptId) return;
      await api().delete_prompt(state.selectedPromptId);
      state.prompts = await api().list_prompts();
      loadPromptIntoEditor(state.prompts[0] ? state.prompts[0].id : null);
      renderActivePromptLabel();
      showToast("Prompt deleted");
    });
    $("btn-apply-prompt").addEventListener("click", async () => {
      const name = $("prompt-name-input").value.trim() || "Custom prompt";
      const content = $("prompt-content-input").value;
      const saved = await api().save_prompt(name, content, state.selectedPromptId);
      state.prompts = await api().list_prompts();
      state.settings.default_prompt_id = saved.id;
      await api().update_settings({ default_prompt_id: saved.id });
      if (state.activeChatId) {
        await api().update_chat_options(state.activeChatId, {
          prompt_id: saved.id,
          system_prompt: saved.content,
        });
        if (state.activeChat) {
          state.activeChat.prompt_id = saved.id;
          state.activeChat.system_prompt = saved.content;
        }
      }
      renderActivePromptLabel();
      closeModal("prompt-modal");
      showToast(`Using "${saved.name}"`);
    });

    // Settings modal
    $("btn-settings").addEventListener("click", openSettingsModal);
    $("btn-pick-workspace").addEventListener("click", async () => {
      const dir = await api().pick_folder();
      if (dir) $("setting-workspace").value = dir;
    });
    $("btn-clear-workspace").addEventListener("click", () => {
      $("setting-workspace").value = "";
    });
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
      updateComposerHint();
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
    $("rename-input").addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        confirmRename();
      }
    });

    // Close modals
    document.querySelectorAll("[data-close]").forEach((btn) => {
      btn.addEventListener("click", () => closeModal(btn.dataset.close));
    });
    document.querySelectorAll(".modal-backdrop").forEach((bd) => {
      bd.addEventListener("click", (e) => {
        if (e.target === bd) bd.hidden = true;
      });
    });

    // Global shortcuts
    document.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "n") {
        e.preventDefault();
        startNewChatDraft();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        $("sidebar").classList.remove("collapsed");
        $("search-input").focus();
      } else if (e.key === "Escape") {
        if (!$("rename-modal").hidden) closeModal("rename-modal");
        else if (!$("prompt-modal").hidden) closeModal("prompt-modal");
        else if (!$("settings-modal").hidden) closeModal("settings-modal");
        else if (state.streaming) api().stop_stream();
      }
    });
  }

  // Boot once pywebview bridge is ready
  function init() {
    wireEvents();
    updateSendButtonState();
    if (window.pywebview && window.pywebview.api) {
      loadBootstrap();
    } else {
      window.addEventListener("pywebviewready", loadBootstrap, { once: true });
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();

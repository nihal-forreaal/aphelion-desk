/* Aphelion v3.0 — Offline engines (highlight.js, Mermaid, KaTeX) + File Editor, Search, Git Center, Preview, Command Palette, Stats */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const api = () => window.pywebview && window.pywebview.api;
  const esc = (s) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  let mermaidReady = false;
  let mermaidSeq = 0;

  function initMermaid() {
    if (window.mermaid && !mermaidReady) {
      try {
        window.mermaid.initialize({
          startOnLoad: false,
          theme: "dark",
          securityLevel: "strict",
          fontFamily: "Inter, Segoe UI, sans-serif",
        });
        mermaidReady = true;
      } catch (e) {}
    }
  }

  // Upgrade code blocks (highlight.js + Mermaid diagrams + HTML Preview button) & KaTeX math
  function enhanceMessagesRoot(root) {
    if (!root) return;
    initMermaid();

    // Highlight.js on code blocks + inject Preview button on HTML blocks + Mermaid render
    root.querySelectorAll(".code-block:not([data-v3-done])").forEach((block) => {
      block.dataset.v3Done = "1";
      const lang = (block.dataset.lang || "").toLowerCase();
      const rawCode = block.dataset.code || "";
      const codeEl = block.querySelector("pre code");

      if (lang === "mermaid" && window.mermaid && mermaidReady) {
        const holder = document.createElement("div");
        holder.className = "mermaid-wrap";
        const id = `aphelion-mm-${++mermaidSeq}`;
        window.mermaid.render(id, rawCode).then(({ svg }) => {
          holder.innerHTML = svg;
          const pre = block.querySelector("pre");
          if (pre) {
            pre.hidden = true;
            block.appendChild(holder);
          }
        }).catch(() => {});
        return;
      }

      if (window.hljs && codeEl) {
        try {
          if (lang && window.hljs.getLanguage(lang)) {
            codeEl.innerHTML = window.hljs.highlight(rawCode, { language: lang }).value;
          } else {
            codeEl.innerHTML = window.hljs.highlightAuto(rawCode).value;
          }
        } catch (e) {}
      }

      if ((lang === "html" || lang === "htm") && !block.querySelector(".preview-html-btn")) {
        const actions = block.querySelector(".code-head-actions");
        if (actions) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "copy-code-btn preview-html-btn";
          btn.textContent = "Preview";
          btn.addEventListener("click", () => openLivePreview(rawCode, "Chat HTML snippet"));
          actions.prepend(btn);
        }
      }
    });

    // KaTeX math inside .msg-body
    if (window.renderMathInElement) {
      root.querySelectorAll(".msg-body:not([data-katex-done])").forEach((body) => {
        if (!body.textContent || (!body.textContent.includes("$") && !body.textContent.includes("\\("))) return;
        try {
          window.renderMathInElement(body, {
            delimiters: [
              { left: "$$", right: "$$", display: true },
              { left: "\\[", right: "\\]", display: true },
              { left: "$", right: "$", display: false },
              { left: "\\(", right: "\\)", display: false },
            ],
            throwOnError: false,
            ignoredTags: ["script", "noscript", "style", "textarea", "pre", "code"],
          });
          body.dataset.katexDone = "1";
        } catch (e) {}
      });
    }
  }

  let enhanceTimer = null;
  function observeMessages() {
    const box = $("messages");
    if (!box) return;
    const obs = new MutationObserver(() => {
      clearTimeout(enhanceTimer);
      enhanceTimer = setTimeout(() => enhanceMessagesRoot(box), 140);
    });
    obs.observe(box, { childList: true, subtree: true });
  }

  // --- Live HTML Preview ---
  let lastPreviewHtml = "";
  function openLivePreview(html, label) {
    lastPreviewHtml = html || "";
    $("preview-source-label").textContent = label || "Preview";
    const frame = $("live-preview-frame");
    if (frame) frame.srcdoc = lastPreviewHtml;
    const drawer = $("ws-drawer");
    if (drawer && drawer.hidden) $("btn-toggle-drawer").click();
    const tab = document.querySelector('.drawer-tab[data-tab="preview"]');
    if (tab) tab.click();
  }

  // --- Extended Drawer Tab switching (Search & Preview) ---
  function wireExtendedTabs() {
    document.querySelectorAll(".drawer-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        const t = tab.dataset.tab;
        const ps = $("pane-search");
        const pp = $("pane-preview");
        if (ps) ps.hidden = t !== "search";
        if (pp) pp.hidden = t !== "preview";
        if (t === "changes") loadGitLog();
      });
    });
    const reload = $("btn-preview-reload");
    if (reload) reload.addEventListener("click", () => {
      $("live-preview-frame").srcdoc = lastPreviewHtml;
    });
  }

  // --- Inline File Editor (+ New / Edit / Save Ctrl+S / Delete) ---
  let editorEditing = false;
  let editorPath = "";
  let editorRaw = "";

  function setEditorMode(editing, path, content) {
    editorEditing = editing;
    editorPath = path || $("ws-preview-path").textContent || "";
    const pre = $("ws-preview-code");
    const ta = $("ws-editor-textarea");
    const editBtn = $("btn-preview-edit");
    const saveBtn = $("btn-preview-save");

    if (editing) {
      editorRaw = content !== undefined ? content : (pre.textContent || "");
      ta.value = editorRaw;
      pre.hidden = true;
      ta.hidden = false;
      editBtn.hidden = true;
      saveBtn.hidden = false;
      ta.focus();
    } else {
      pre.hidden = false;
      ta.hidden = true;
      editBtn.hidden = false;
      saveBtn.hidden = true;
    }
  }

  async function saveCurrentEdit() {
    if (!editorEditing || !editorPath) return;
    const content = $("ws-editor-textarea").value;
    const res = await api().ws_write_file(editorPath, content);
    if (res && res.ok) {
      setEditorMode(false, editorPath);
      const pre = $("ws-preview-code");
      if (window.hljs) {
        try { pre.innerHTML = window.hljs.highlightAuto(content).value; } catch (e) { pre.textContent = content; }
      } else {
        pre.textContent = content;
      }
      if (/\.(html?|htm)$/i.test(editorPath)) {
        lastPreviewHtml = content;
        $("preview-source-label").textContent = editorPath;
        $("live-preview-frame").srcdoc = content;
      }
      showToastMsg(`Saved ${editorPath}`);
    } else {
      showToastMsg((res && res.error) || "Failed to save file");
    }
  }

  function showToastMsg(msg) {
    const el = $("toast");
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(window.__v3ToastTimer);
    window.__v3ToastTimer = setTimeout(() => { el.hidden = true; }, 2400);
  }

  function wireFileEditor() {
    $("btn-preview-edit").addEventListener("click", async () => {
      const p = $("ws-preview-path").textContent;
      if (!p) return;
      const res = await api().ws_read_file(p);
      if (res && !res.error && !res.binary) setEditorMode(true, p, res.content || "");
      else showToastMsg("Cannot edit binary/large file");
    });
    $("btn-preview-save").addEventListener("click", saveCurrentEdit);
    $("btn-preview-close").addEventListener("click", () => setEditorMode(false));
    $("ws-editor-textarea").addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        saveCurrentEdit();
      } else if (e.key === "Tab") {
        e.preventDefault();
        const ta = e.target;
        const s = ta.selectionStart;
        ta.value = ta.value.slice(0, s) + "  " + ta.value.slice(ta.selectionEnd);
        ta.selectionStart = ta.selectionEnd = s + 2;
      }
    });
    $("btn-new-file").addEventListener("click", () => {
      $("save-file-input").value = "new_file.py";
      $("save-file-modal").hidden = false;
      setTimeout(() => { $("save-file-input").focus(); $("save-file-input").select(); }, 20);
    });
    $("btn-preview-delete").addEventListener("click", async () => {
      const p = $("ws-preview-path").textContent;
      if (!p) return;
      const res = await api().ws_delete_file(p);
      if (res && res.ok) {
        $("ws-file-preview").hidden = true;
        setEditorMode(false);
        showToastMsg(`Deleted ${p}`);
        $("btn-ws-refresh").click();
      } else {
        showToastMsg((res && res.error) || "Delete failed");
      }
    });
    // Auto-reset edit mode when opening another file
    $("ws-file-list").addEventListener("click", () => setEditorMode(false));
  }

  // --- Search in Files ---
  async function runGrep() {
    const q = $("ws-grep-input").value.trim();
    const out = $("ws-grep-results");
    if (!q) { out.innerHTML = `<div class="pane-empty">Enter a keyword to search across your project.</div>`; return; }
    out.innerHTML = `<div class="pane-empty">Searching...</div>`;
    const hits = await api().ws_search_files(q);
    if (!hits || !hits.length) {
      out.innerHTML = `<div class="pane-empty">No matches for "${esc(q)}".</div>`;
      return;
    }
    out.innerHTML = hits
      .map(
        (h) =>
          `<button type="button" class="grep-hit" data-path="${esc(h.path)}">` +
            `<div class="grep-hit-head"><span>${esc(h.path)}</span><span class="fsize">:${h.line}</span></div>` +
            `<div class="grep-hit-line">${esc(h.preview)}</div>` +
          `</button>`
      )
      .join("");
  }

  function wireSearchInFiles() {
    $("btn-grep-run").addEventListener("click", runGrep);
    $("ws-grep-input").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); runGrep(); } });
    $("ws-grep-results").addEventListener("click", async (e) => {
      const btn = e.target.closest(".grep-hit");
      if (!btn) return;
      const p = btn.dataset.path;
      document.querySelector('.drawer-tab[data-tab="files"]').click();
      const res = await api().ws_read_file(p);
      if (res && !res.error) {
        $("ws-preview-path").textContent = res.path;
        const pre = $("ws-preview-code");
        if (window.hljs && !res.binary) {
          try { pre.innerHTML = window.hljs.highlightAuto(res.content || "").value; } catch (err) { pre.textContent = res.content || ""; }
        } else {
          pre.textContent = res.content || "";
        }
        $("ws-file-preview").hidden = false;
      }
    });
  }

  // --- Full Git Control Center ---
  async function loadGitLog() {
    const el = $("git-log-list");
    if (!el || !api()) return;
    const log = await api().ws_git_log(10);
    if (!log || !log.length) {
      el.innerHTML = `<div class="pane-empty" style="padding:8px;">No commits yet.</div>`;
      return;
    }
    el.innerHTML = log
      .map(
        (c) =>
          `<div class="git-log-row">` +
            `<span class="git-hash">${esc(c.hash)}</span>` +
            `<span class="git-subj" title="${esc(c.subject)}">${esc(c.subject)}</span>` +
            `<span class="git-when">${esc(c.when)}</span>` +
          `</div>`
      )
      .join("");
  }

  function wireGitCenter() {
    $("btn-git-stage-all").addEventListener("click", async () => {
      const res = await api().ws_git_action("stage_all", ".");
      showToastMsg(res && res.error ? res.error : "Staged all changes");
      $("btn-ws-refresh").click();
    });
    $("btn-git-pull").addEventListener("click", async () => {
      showToastMsg("Pulling...");
      const res = await api().ws_git_pull();
      showToastMsg(res && res.error ? res.error : "Pulled latest changes");
      $("btn-ws-refresh").click();
      loadGitLog();
    });
    $("btn-git-push").addEventListener("click", async () => {
      showToastMsg("Pushing...");
      const res = await api().ws_git_push();
      showToastMsg(res && res.error ? res.error : "Pushed to remote");
    });
    $("btn-git-commit").addEventListener("click", async () => {
      const msg = $("git-commit-input").value.trim();
      const res = await api().ws_git_commit(msg);
      if (res && res.ok) {
        $("git-commit-input").value = "";
        showToastMsg("Committed!");
        $("btn-ws-refresh").click();
        loadGitLog();
      } else {
        showToastMsg((res && res.error) || "Commit failed");
      }
    });
    $("btn-git-ai-msg").addEventListener("click", async () => {
      let diff = (await api().ws_git_diff("", true)).diff || "";
      if (!diff.trim()) diff = (await api().ws_git_diff("", false)).diff || "";
      if (!diff.trim()) { showToastMsg("No git diff to summarize."); return; }
      $("composer-input").value = `Write ONE short conventional git commit message (max 72 chars, no quotes) for this diff:\n\n\`\`\`diff\n${diff.slice(0, 6000)}\n\`\`\``;
      $("composer-input").dispatchEvent(new Event("input"));
      $("composer-input").focus();
      showToastMsg("Press Enter to generate commit message");
    });
  }

  // --- Command Palette (Ctrl+Shift+P) ---
  const PALETTE_ACTIONS = [
    { name: "New chat", hint: "Ctrl+N", run: () => $("btn-new-chat").click() },
    { name: "Search chats", hint: "Ctrl+K", run: () => { $("sidebar").classList.remove("collapsed"); $("search-input").focus(); } },
    { name: "Open Files drawer", hint: "Ctrl+E", run: () => { if ($("ws-drawer").hidden) $("btn-toggle-drawer").click(); document.querySelector('.drawer-tab[data-tab="files"]').click(); } },
    { name: "Search in project files", hint: "/search", run: () => { if ($("ws-drawer").hidden) $("btn-toggle-drawer").click(); document.querySelector('.drawer-tab[data-tab="search"]').click(); setTimeout(() => $("ws-grep-input").focus(), 40); } },
    { name: "Open Git Changes & Commits", hint: "/diff", run: () => { if ($("ws-drawer").hidden) $("btn-toggle-drawer").click(); document.querySelector('.drawer-tab[data-tab="changes"]').click(); loadGitLog(); } },
    { name: "Open Integrated Terminal", hint: "/terminal", run: () => { if ($("ws-drawer").hidden) $("btn-toggle-drawer").click(); document.querySelector('.drawer-tab[data-tab="terminal"]').click(); setTimeout(() => $("term-input").focus(), 40); } },
    { name: "Open Live HTML Preview", hint: "/preview", run: () => { if ($("ws-drawer").hidden) $("btn-toggle-drawer").click(); document.querySelector('.drawer-tab[data-tab="preview"]').click(); } },
    { name: "Switch to Ask mode (safe)", hint: "", run: () => document.querySelector('.mode-btn[data-mode="plan"]').click() },
    { name: "Switch to Build mode (edit files)", hint: "", run: () => document.querySelector('.mode-btn[data-mode="accept-edits"]').click() },
    { name: "Switch provider: Google", hint: "agy", run: () => switchProvider("agy") },
    { name: "Switch provider: OpenAI Codex", hint: "codex", run: () => switchProvider("codex") },
    { name: "Switch provider: Claude Code", hint: "claude", run: () => switchProvider("claude") },
    { name: "Usage & System Stats", hint: "", run: () => openStatsModal() },
    { name: "Export chat to Markdown", hint: "", run: () => $("btn-export-chat").click() },
    { name: "Open Settings", hint: "", run: () => $("btn-settings").click() },
    { name: "Refresh Google auth & quota", hint: "", run: () => $("btn-refresh").click() },
    { name: "Choose project folder", hint: "", run: () => $("btn-top-folder").click() },
  ];

  function switchProvider(prov) {
    const sel = $("provider-select");
    if (!sel) return;
    sel.value = prov;
    sel.dispatchEvent(new Event("change"));
  }

  let palIdx = 0;
  let palFiltered = PALETTE_ACTIONS.slice();

  function renderPalette() {
    const q = ($("palette-input").value || "").trim().toLowerCase();
    palFiltered = PALETTE_ACTIONS.filter((a) => !q || a.name.toLowerCase().includes(q) || a.hint.toLowerCase().includes(q));
    palIdx = Math.min(palIdx, Math.max(0, palFiltered.length - 1));
    $("palette-list").innerHTML = palFiltered
      .map(
        (a, i) =>
          `<button type="button" class="ac-item ${i === palIdx ? "selected" : ""}" data-pidx="${i}">` +
            `<span>${esc(a.name)}</span>` +
            `<span class="ac-desc">${esc(a.hint)}</span>` +
          `</button>`
      )
      .join("") || `<div class="pane-empty">No matching commands.</div>`;
  }

  function openPalette() {
    $("palette-modal").hidden = false;
    $("palette-input").value = "";
    palIdx = 0;
    renderPalette();
    setTimeout(() => $("palette-input").focus(), 15);
  }

  function wirePalette() {
    $("palette-input").addEventListener("input", () => { palIdx = 0; renderPalette(); });
    $("palette-input").addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") { e.preventDefault(); palIdx = (palIdx + 1) % Math.max(1, palFiltered.length); renderPalette(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); palIdx = (palIdx - 1 + Math.max(1, palFiltered.length)) % Math.max(1, palFiltered.length); renderPalette(); }
      else if (e.key === "Enter" && palFiltered[palIdx]) {
        e.preventDefault();
        $("palette-modal").hidden = true;
        palFiltered[palIdx].run();
      }
    });
    $("palette-list").addEventListener("click", (e) => {
      const btn = e.target.closest(".ac-item");
      if (!btn) return;
      const item = palFiltered[Number(btn.dataset.pidx)];
      $("palette-modal").hidden = true;
      if (item) item.run();
    });
    document.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "p") {
        e.preventDefault();
        openPalette();
      } else if (e.key === "Escape") {
        if (!$("palette-modal").hidden) $("palette-modal").hidden = true;
        else if (!$("stats-modal").hidden) $("stats-modal").hidden = true;
      }
    });
  }

  // --- Usage & System Stats Dashboard ---
  async function openStatsModal() {
    $("stats-modal").hidden = false;
    const body = $("stats-modal-body");
    body.innerHTML = `<div class="pane-empty">Loading stats...</div>`;
    try {
      const [stats, sys] = await Promise.all([api().get_analytics(), api().get_system_stats()]);
      const provs = Object.entries(stats.by_provider || {});
      const maxTok = Math.max(1, ...provs.map(([, v]) => v.tokens || 0));
      body.innerHTML =
        `<div class="stat-grid">` +
          `<div class="stat-card"><span class="stat-val">${stats.total_chats}</span><span class="stat-lbl">Chats</span></div>` +
          `<div class="stat-card"><span class="stat-val">${stats.total_messages}</span><span class="stat-lbl">Messages</span></div>` +
          `<div class="stat-card"><span class="stat-val">${Number(stats.total_tokens || 0).toLocaleString()}</span><span class="stat-lbl">Tokens</span></div>` +
        `</div>` +
        (sys && sys.ok
          ? `<div class="settings-section"><h3>Live System</h3>` +
            `<div class="cli-row"><span>Aphelion RAM</span><span class="badge ok">${sys.app_ram_mb} MB</span></div>` +
            `<div class="cli-row" style="margin-top:6px;"><span>PC CPU / RAM Free</span><span class="badge off">${sys.sys_cpu_pct}% · ${sys.sys_ram_free_gb}/${sys.sys_ram_total_gb} GB</span></div>` +
            `</div>`
          : "") +
        `<div class="settings-section"><h3>Usage by Provider</h3>` +
          (provs.length
            ? provs.map(([p, v]) => {
                const pct = Math.max(4, Math.round(((v.tokens || 0) / maxTok) * 100));
                return `<div class="quota-row" style="margin-top:7px;"><div class="quota-label"><span>${esc(p)} (${v.replies} replies)</span><span>${Number(v.tokens || 0).toLocaleString()} tok</span></div><div class="quota-track"><div class="quota-fill" style="width:${pct}%"></div></div></div>`;
              }).join("")
            : `<div class="hint">Send a message to start tracking usage.</div>`) +
        `</div>` +
        `<div class="settings-section"><h3>Top Models</h3>` +
          ((stats.top_models || []).length
            ? stats.top_models.map((m) => `<div class="cli-row" style="margin-top:5px;"><span>${esc(m.name)}</span><span class="badge off">${m.count}</span></div>`).join("")
            : `<div class="hint">No replies yet.</div>`) +
        `</div>`;
    } catch (e) {
      body.innerHTML = `<div class="pane-empty">Could not load stats.</div>`;
    }
  }

  function startTelemetryLoop() {
    const el = $("sys-telemetry");
    if (!el) return;
    const tick = async () => {
      try {
        if (!api() || !api().get_system_stats) return;
        const s = await api().get_system_stats();
        if (s && s.ok) el.textContent = `CPU ${s.sys_cpu_pct}% · RAM ${s.app_ram_mb} MB`;
      } catch (e) {}
    };
    setTimeout(tick, 2000);
    setInterval(tick, 5000);
  }

  function boot() {
    observeMessages();
    wireExtendedTabs();
    wireFileEditor();
    wireSearchInFiles();
    wireGitCenter();
    wirePalette();
    $("btn-stats").addEventListener("click", openStatsModal);
    startTelemetryLoop();
  }

  document.addEventListener("DOMContentLoaded", boot);
})();

// GitHub Releases admin dashboard: small enhancements on top of the pages.
// Everything still works without this script; it only adds live numbers,
// filtering, the live log and the update preview.
(() => {
  "use strict";

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

  function ago(timestamp) {
    const seconds = Math.round((Date.now() - timestamp) / 1000);
    const value = Math.abs(seconds);
    if (value < 45) return seconds < 0 ? "in a moment" : "just now";
    let text;
    if (value < 3600) text = `${Math.round(value / 60)} min`;
    else if (value < 86400) text = `${Math.round(value / 3600)} h`;
    else text = `${Math.round(value / 86400)} d`;
    return seconds < 0 ? `in ${text}` : `${text} ago`;
  }

  function duration(ms) {
    const minutes = Math.floor(ms / 60000);
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor((minutes % 1440) / 60);
    if (days > 0) return `${days}d ${hours}h`;
    if (hours > 0) return `${hours}h ${minutes % 60}m`;
    return `${minutes}m`;
  }

  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

  // Relative times ("3 min ago") stay current.
  function refreshTimes() {
    for (const element of $$("time[data-time]")) {
      element.textContent = ago(Number(element.dataset.time));
    }
  }
  setInterval(refreshTimes, 30_000);

  // Mobile menu
  const toggle = $("[data-nav-toggle]");
  toggle?.addEventListener("click", () => {
    const open = $("#sidebar").classList.toggle("open");
    toggle.setAttribute("aria-expanded", String(open));
  });

  // Confirm dangerous actions
  for (const form of $$("form[data-confirm]")) {
    form.addEventListener("submit", (event) => {
      if (!window.confirm(form.dataset.confirm)) event.preventDefault();
    });
  }

  // Clickable table rows
  for (const row of $$("tr[data-href]")) {
    row.addEventListener("click", (event) => {
      if (event.target.closest("a, button, form, input")) return;
      window.location.href = row.dataset.href;
    });
  }

  // Search and filter chips for tables
  function applyFilters(tableId) {
    const table = document.getElementById(tableId);
    if (!table) return;
    const query = ($(`[data-filter="${tableId}"]`)?.value ?? "").trim().toLowerCase();
    const chip = $(`[data-chip-group][data-target="${tableId}"] .chip.active`)?.dataset.chip ?? "all";
    let shown = 0;
    for (const row of $$("tbody tr", table)) {
      let visible = !query || (row.dataset.search ?? row.textContent.toLowerCase()).includes(query);
      if (visible && chip !== "all") {
        visible = chip.startsWith("type:") ? row.dataset.type === chip.slice(5) : row.dataset.state === chip;
      }
      row.hidden = !visible;
      if (visible) shown += 1;
    }
    const empty = table.parentElement.querySelector(".no-results");
    if (empty) empty.hidden = shown > 0;
  }
  for (const input of $$("[data-filter]")) {
    input.addEventListener("input", () => applyFilters(input.dataset.filter));
  }
  for (const group of $$("[data-chip-group]")) {
    group.addEventListener("click", (event) => {
      const chip = event.target.closest(".chip");
      if (!chip) return;
      $$(".chip", group).forEach((other) => other.classList.toggle("active", other === chip));
      applyFilters(group.dataset.target);
    });
    applyFilters(group.dataset.target);
  }

  // Live numbers (servers, failing watches, last check, ...)
  async function refreshSummary() {
    try {
      const response = await fetch("/admin/api/summary", { headers: { Accept: "application/json" } });
      if (response.status === 401) {
        window.location.href = "/admin/login";
        return;
      }
      const data = await response.json();
      for (const element of $$("[data-live]")) {
        const key = element.dataset.live;
        if (key === "uptime") element.textContent = duration(data.uptimeMs);
        else if (key === "ping") element.textContent = data.ping !== null ? `${data.ping} ms` : "";
        else if (key in data && data[key] !== null) element.textContent = Number(data[key]).toLocaleString("en-US");
      }
      for (const element of $$("[data-live-time]")) {
        const value = data[element.dataset.liveTime];
        if (value) element.textContent = ago(value);
      }
      for (const pill of $$("[data-live-status]")) {
        const state = !data.online ? ["bad", "Offline"] : data.checking ? ["info", "Checking…"] : ["ok", "Online"];
        pill.className = `pill ${state[0]}`;
        pill.innerHTML = `<i></i>${state[1]}`;
      }
    } catch {
      // Offline for a moment; try again next time.
    }
  }
  if ($("[data-live], [data-live-status]")) {
    setInterval(refreshSummary, 15_000);
  }

  // Pages that refresh on their own while something is running.
  const reload = $("[data-reload]");
  if (reload) setTimeout(() => window.location.reload(), Number(reload.dataset.reload) * 1000);

  // Live log
  const logview = $("[data-logview]");
  if (logview) {
    let lastId = 0;
    let paused = false;
    let level = "all";
    let query = "";
    const lines = [];
    const order = { trace: 0, debug: 1, info: 2, warn: 3, error: 4 };
    const pause = $("[data-log-pause]");
    const count = $("[data-log-count]");
    const nearBottom = () => logview.scrollHeight - logview.scrollTop - logview.clientHeight < 60;

    const render = (line) => {
      const row = document.createElement("div");
      row.className = `log-line ${line.level}`;
      const when = new Date(line.at);
      const stamp = `${when.toLocaleDateString("en-CA")} ${when.toLocaleTimeString("en-GB")}`;
      let text = escapeHtml(line.text);
      if (query) {
        const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
        text = text.replace(pattern, (match) => `<mark>${match}</mark>`);
      }
      row.innerHTML = `<span class="t">${stamp}</span><span class="l">${line.level.toUpperCase()}</span><span class="m">${text}</span>`;
      return row;
    };
    const visible = (line) => (level === "all" || order[line.level] >= order[level]) && (!query || line.text.toLowerCase().includes(query.toLowerCase()));
    const redraw = () => {
      logview.replaceChildren(...lines.filter(visible).map(render));
      if (!logview.children.length) logview.innerHTML = '<div class="log-empty muted">No log lines match.</div>';
      logview.scrollTop = logview.scrollHeight;
      count.textContent = `${lines.filter(visible).length.toLocaleString("en-US")} lines`;
    };

    async function poll() {
      if (paused) return;
      try {
        const response = await fetch(`/admin/api/logs?after=${lastId}`, { headers: { Accept: "application/json" } });
        if (response.status === 401) {
          window.location.href = "/admin/login";
          return;
        }
        const { lines: fresh } = await response.json();
        if (lastId === 0) {
          lines.push(...fresh);
          lastId = fresh.at(-1)?.id ?? 0;
          redraw();
          return;
        }
        if (!fresh.length) return;
        const stick = nearBottom();
        $(".log-empty", logview)?.remove();
        for (const line of fresh) {
          lines.push(line);
          if (visible(line)) logview.append(render(line));
        }
        lastId = fresh.at(-1).id;
        if (lines.length > 2000) lines.splice(0, lines.length - 2000);
        if (stick) logview.scrollTop = logview.scrollHeight;
        count.textContent = `${lines.filter(visible).length.toLocaleString("en-US")} lines`;
      } catch {
        // Try again next time.
      }
    }
    poll();
    setInterval(poll, 2500);

    pause.addEventListener("click", () => {
      paused = !paused;
      pause.classList.toggle("on", paused);
      $("span", pause).textContent = paused ? "Paused" : "Pause";
      if (!paused) poll();
    });
    $("[data-log-bottom]").addEventListener("click", () => { logview.scrollTop = logview.scrollHeight; });
    $("[data-log-levels]").addEventListener("click", (event) => {
      const chip = event.target.closest(".chip");
      if (!chip) return;
      level = chip.dataset.level;
      $$("[data-log-levels] .chip").forEach((other) => other.classList.toggle("active", other === chip));
      redraw();
    });
    let searchTimer;
    $("[data-log-search]").addEventListener("input", (event) => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => { query = event.target.value.trim(); redraw(); }, 150);
    });
  }

  // Update composer: live Discord-style preview
  const composer = $("#composer");
  if (composer) {
    const output = $("[data-preview-content]");
    const field = (name) => composer.elements[name];
    const picker = $("[data-color-picker]");
    const FOOTER = "GitHub Releases update · Server managers can change or turn these off with /channel updates";

    // A small, safe subset of Discord Markdown.
    function markdown(source) {
      const inline = (text) => escapeHtml(text)
        .replace(/`([^`]+)`/g, "<code>$1</code>")
        .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
        .replace(/__([^_]+)__/g, "<u>$1</u>")
        .replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>")
        .replace(/~~([^~]+)~~/g, "<s>$1</s>")
        .replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g, '<a href="$2" rel="noreferrer" target="_blank">$1</a>')
        .replace(/(^|\s)(https:\/\/[^\s<]+)/g, '$1<a href="$2" rel="noreferrer" target="_blank">$2</a>');
      return source.split("\n").map((line) => {
        let match;
        if ((match = line.match(/^(#{1,3}) (.+)/))) return `<h${match[1].length}>${inline(match[2])}</h${match[1].length}>`;
        if ((match = line.match(/^-# (.+)/))) return `<p class="subtext">${inline(match[1])}</p>`;
        if ((match = line.match(/^> ?(.*)/))) return `<p class="quote">${inline(match[1])}</p>`;
        if ((match = line.match(/^[-*] (.+)/))) return `<p>• ${inline(match[1])}</p>`;
        return `<p>${line ? inline(line) : "&nbsp;"}</p>`;
      }).join("");
    }

    function update() {
      const style = field("style").value;
      const title = field("title").value.trim();
      const message = field("message").value;
      const image = field("image").value.trim();
      const color = /^#?[0-9a-f]{6}$/i.test(field("color").value.trim()) ? `#${field("color").value.trim().replace("#", "")}` : "#5865f2";
      $$("[data-embed-only]").forEach((element) => { element.style.opacity = style === "embed" ? "1" : "0.45"; });
      const counter = $("[data-counter=message]");
      if (counter) counter.textContent = `${message.length.toLocaleString("en-US")} / ${style === "embed" ? "4,000" : "~1,900"}`;
      if (!message.trim() && !title) {
        output.innerHTML = '<p class="muted">Start typing to see a preview.</p>';
        return;
      }
      const imageHtml = /^https:\/\/\S+$/.test(image) ? `<img class="preview-image" src="${escapeHtml(image)}" alt="" referrerpolicy="no-referrer">` : "";
      if (style === "embed") {
        output.innerHTML = `<div class="embed" style="--embed:${color}">${title ? `<div class="embed-title">${escapeHtml(title)}</div>` : ""}${markdown(message)}${imageHtml}<div class="embed-footer">${escapeHtml(FOOTER)} • Today</div></div>`;
      } else {
        output.innerHTML = markdown(`${title ? `## ${title}\n` : ""}${message}`) + (imageHtml ? imageHtml : "") + `<p class="subtext">${escapeHtml(FOOTER)}</p>`;
      }
    }
    composer.addEventListener("input", (event) => {
      if (event.target === picker) field("color").value = picker.value.toUpperCase();
      if (event.target === field("color") && /^#?[0-9a-f]{6}$/i.test(event.target.value.trim())) picker.value = `#${event.target.value.trim().replace("#", "")}`;
      update();
    });
    composer.addEventListener("change", update);
    composer.addEventListener("submit", (event) => {
      if (event.submitter?.value === "send" && !window.confirm("Send this update to every server now?")) event.preventDefault();
    });
    update();
  }
})();

// HTML for the admin dashboard. Everything shown is escaped with esc().

const ASSET_VERSION = "5";

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function num(value) {
  return Number.isFinite(value) ? value.toLocaleString("en-US") : "–";
}

function bytes(value) {
  if (!Number.isFinite(value) || value <= 0) return "–";
  const units = ["B", "KB", "MB", "GB"];
  let size = value;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${size >= 100 || unit === 0 ? Math.round(size) : size.toFixed(1)} ${units[unit]}`;
}

function duration(ms) {
  if (!Number.isFinite(ms)) return "–";
  const minutes = Math.floor(ms / 60000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes % 60}m`;
  return `${Math.max(minutes, 0)}m`;
}

function ago(timestamp, now = Date.now()) {
  if (!timestamp) return "never";
  const seconds = Math.round((now - timestamp) / 1000);
  const future = seconds < 0;
  const value = Math.abs(seconds);
  let text;
  if (value < 45) text = future ? "in a moment" : "just now";
  else if (value < 3600) text = `${Math.round(value / 60)} min`;
  else if (value < 86400) text = `${Math.round(value / 3600)} h`;
  else text = `${Math.round(value / 86400)} d`;
  if (value < 45) return text;
  return future ? `in ${text}` : `${text} ago`;
}

/** A time that the page's script keeps up to date ("3 min ago"). */
function time(timestamp, fallback = "never") {
  if (!timestamp) return `<span class="muted">${esc(fallback)}</span>`;
  const date = new Date(timestamp);
  return `<time data-time="${timestamp}" datetime="${date.toISOString()}" title="${esc(date.toLocaleString("en-GB"))}">${esc(ago(timestamp))}</time>`;
}

const ICONS = {
  overview: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
  servers: '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/>',
  watches: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  activity: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
  updates: '<path d="M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/>',
  logs: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 9 3 3-3 3M13 15h4"/>',
  system: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M10 10h4v4h-4zM9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
  logout: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3"/><path d="M10 17l-5-5 5-5M5 12h11"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.9-3M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.9 3M20 20v-4h-4"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  unplug: '<path d="M9 7V3M15 7V3M7 7h10v4a5 5 0 0 1-10 0V7zM12 16v5"/><path d="M3 3l18 18"/>',
  leave: '<path d="M13 4H6a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h7"/><path d="M16 8l4 4-4 4M20 12H10"/>',
  send: '<path d="M21 3 10 14M21 3l-7 18-4-7-7-4 18-7z"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  back: '<path d="M15 18l-6-6 6-6"/>',
  pause: '<rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>',
  down: '<path d="M12 5v14M6 13l6 6 6-6"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7"/>',
  alert: '<path d="M12 3l9.5 17h-19z"/><path d="M12 10v4M12 17.5h.01"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
};

function icon(name, className = "icon") {
  return `<svg class="${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] ?? ""}</svg>`;
}

const KIND_LABELS = {
  releases: "Release",
  deployments: "Deployment",
  tags: "Tag",
  commits: "Commits",
  issues: "Issue",
  pulls: "Pull request",
  stars: "Star milestone",
  digest: "Digest",
  edited: "Release edited",
  error: "Watch failing",
  recovered: "Watch recovered",
  joined: "Joined server",
  left: "Left server",
  broadcast: "Update sent",
  github: "GitHub connected",
};
const WATCH_LABELS = {
  releases: "Releases",
  deployments: "Deployments",
  tags: "Tags",
  commits: "Commits",
  issues: "Issues",
  pulls: "Pull requests",
  stars: "Stars",
  digest: "Digests",
};

function badge(kind, label = WATCH_LABELS[kind] ?? KIND_LABELS[kind] ?? kind) {
  return `<span class="badge k-${esc(kind)}"><i></i>${esc(label)}</span>`;
}

function avatar(url, name, size = "md") {
  if (url) {
    return `<img class="avatar ${size}" src="${esc(url)}" alt="" loading="lazy">`;
  }
  const initials = String(name ?? "?").split(/\s+/).filter(Boolean).slice(0, 2).map((word) => [...word][0]).join("").toUpperCase() || "?";
  return `<span class="avatar ${size} initials" aria-hidden="true">${esc(initials)}</span>`;
}

function plural(count, word, many = `${word}s`) {
  return `${num(count)} ${Number(count) === 1 ? word : many}`;
}

function csrfField(csrf) {
  return `<input type="hidden" name="csrf" value="${esc(csrf)}">`;
}

/** A small form with one button that posts an action. */
function actionButton({ action, csrf, label, iconName, fields = {}, back = null, kind = "", confirm = null, small = false }) {
  const hidden = Object.entries(back ? { ...fields, back } : fields).map(([name, value]) => `<input type="hidden" name="${esc(name)}" value="${esc(value)}">`).join("");
  return `<form method="post" action="${esc(action)}" class="inline"${confirm ? ` data-confirm="${esc(confirm)}"` : ""}>${csrfField(csrf)}${hidden}<button type="submit" class="btn ${kind}${small ? " sm" : ""}">${iconName ? icon(iconName) : ""}<span>${esc(label)}</span></button></form>`;
}

const NAV = [
  { id: "overview", href: "/admin", label: "Overview" },
  { id: "servers", href: "/admin/servers", label: "Servers" },
  { id: "watches", href: "/admin/watches", label: "Watches" },
  { id: "activity", href: "/admin/activity", label: "Activity" },
  { id: "updates", href: "/admin/updates", label: "Updates" },
  { id: "logs", href: "/admin/logs", label: "Logs" },
  { id: "system", href: "/admin/system", label: "System" },
];

function statusPill(summary) {
  if (!summary.online) return '<span class="pill bad" data-live-status><i></i>Offline</span>';
  if (summary.checking) return '<span class="pill info" data-live-status><i></i>Checking…</span>';
  return '<span class="pill ok" data-live-status><i></i>Online</span>';
}

function head(title) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${esc(title)}</title>
<link rel="stylesheet" href="/admin/assets/dashboard.css?v=${ASSET_VERSION}">
<script src="/admin/assets/dashboard.js?v=${ASSET_VERSION}" defer></script>
</head>`;
}

function layout({ title, active, subtitle = "", actions = "", body, ctx }) {
  const { summary, csrf, notice } = ctx;
  const nav = NAV.map((item) => {
    const count = item.id === "watches" && summary.failing > 0
      ? `<span class="count bad" data-live="failing">${num(summary.failing)}</span>`
      : item.id === "servers" ? `<span class="count" data-live="servers">${num(summary.servers)}</span>` : "";
    return `<a href="${item.href}" class="${item.id === active ? "active" : ""}"${item.id === active ? ' aria-current="page"' : ""}>${icon(item.id)}<span>${item.label}</span>${count}</a>`;
  }).join("");
  return `${head(`${title} · ${summary.bot.name}`)}
<body data-page="${esc(active)}">
<div class="app">
  <aside class="sidebar" id="sidebar">
    <div class="brand">
      ${avatar(summary.bot.avatarUrl, summary.bot.name, "lg")}
      <div><strong>${esc(summary.bot.name)}</strong><span>Admin</span></div>
      <button class="nav-toggle" type="button" data-nav-toggle aria-label="Menu" aria-expanded="false">${icon("menu")}</button>
    </div>
    <nav class="nav">${nav}</nav>
    <div class="side-foot">
      <div class="side-status">${statusPill(summary)}<span class="muted small" data-live="ping">${summary.ping !== null ? `${summary.ping} ms` : ""}</span></div>
      <div class="muted small">v${esc(summary.version ?? "?")}${summary.commit ? ` · ${esc(summary.commit)}` : ""}</div>
      <form method="post" action="/admin/logout">${csrfField(csrf)}<button type="submit" class="btn ghost sm wide">${icon("logout")}<span>Log out</span></button></form>
    </div>
  </aside>
  <main class="main">
    <header class="page-head">
      <div><h1>${esc(title)}</h1>${subtitle ? `<p class="sub">${subtitle}</p>` : ""}</div>
      <div class="actions">${actions}</div>
    </header>
    ${notice ? `<div class="notice ${notice.ok ? "ok" : "bad"}" role="status">${icon(notice.ok ? "check" : "alert")}<span>${esc(notice.text)}</span></div>` : ""}
    ${body}
  </main>
</div>
</body>
</html>`;
}

function emptyState(text, hint = "") {
  return `<div class="empty"><p>${esc(text)}</p>${hint ? `<p class="muted small">${hint}</p>` : ""}</div>`;
}

function eventText(event, { showServer = true } = {}) {
  const where = event.guildId && showServer ? `<a href="/admin/servers/${esc(event.guildId)}">${esc(event.guildName ?? event.guildId)}</a>` : "";
  const repo = event.repository ? `<a class="mono" href="https://github.com/${esc(event.repository)}" rel="noreferrer" target="_blank">${esc(event.repository)}</a>` : "";
  const detail = event.detail ? `<span class="detail">${esc(event.detail)}</span>` : "";
  switch (event.kind) {
    case "joined": return `Joined ${where}`;
    case "left": return `Left ${where || esc(event.detail ?? "a server")}`;
    case "error": return `${repo} ${event.detail ? `(${esc(event.detail)}) ` : ""}started failing${where ? ` in ${where}` : ""}`;
    case "recovered": return `${repo} ${event.detail ? `(${esc(event.detail)}) ` : ""}works again${where ? ` in ${where}` : ""}`;
    case "broadcast": return `Update sent: ${detail}`;
    case "github": return `${where || "The server"} connected GitHub ${detail}`;
    case "edited": return `Edited release ${detail} of ${repo}${where ? ` in ${where}` : ""}`;
    case "commits": return `${detail} pushed to ${repo}${where ? ` · ${where}` : ""}`;
    case "stars": return `${repo} reached ${detail}${where ? ` · ${where}` : ""}`;
    case "digest": return `Digest of ${detail} from ${repo}${where ? ` · ${where}` : ""}`;
    default: return `${esc(KIND_LABELS[event.kind] ?? event.kind)} ${detail} in ${repo}${where ? ` · ${where}` : ""}`;
  }
}

function feed(events, { compact = false, showServer = true } = {}) {
  if (events.length === 0) {
    return emptyState("Nothing has happened yet.", "Announcements, joins and errors show up here.");
  }
  return `<ul class="feed${compact ? " compact" : ""}">${events.map((event) => `
    <li class="k-${esc(event.kind)}">
      <span class="feed-dot"></span>
      <div class="feed-body"><div class="feed-kind">${esc(KIND_LABELS[event.kind] ?? event.kind)}</div><div class="feed-text">${eventText(event, { showServer })}</div></div>
      <div class="feed-time">${time(event.at)}</div>
    </li>`).join("")}</ul>`;
}

const CHART_KINDS = ["releases", "deployments", "tags", "commits", "issues", "pulls", "stars", "digest"];

function activityChart(days) {
  const max = Math.max(1, ...days.map((day) => day.total));
  const step = max <= 4 ? 1 : Math.ceil(max / 4);
  const top = Math.ceil(max / step) * step;
  const percent = (value) => `${((value / top) * 100).toFixed(2)}%`;
  const ticks = [];
  for (let value = 0; value <= top; value += step) {
    ticks.push(`<div class="chart-tick" style="bottom:${percent(value)}"><span>${value}</span></div>`);
  }
  const columns = days.map((day, index) => {
    const label = new Date(day.date).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
    const fromEnd = days.length - 1 - index;
    const labelClass = fromEnd % 2 ? "hide" : fromEnd % 4 ? "minor" : "";
    const kinds = CHART_KINDS.filter((kind) => day.counts[kind]);
    const tooltip = `${label}: ${day.total} announcement${day.total === 1 ? "" : "s"}${day.total ? ` (${kinds.map((kind) => `${day.counts[kind]} ${(WATCH_LABELS[kind] ?? kind).toLowerCase()}`).join(", ")})` : ""}`;
    const segments = kinds.map((kind) => `<i class="k-${kind}" style="flex:${day.counts[kind]} 1 0"></i>`).join("");
    return `<div class="chart-col" title="${esc(tooltip)}"><div class="chart-stack" style="height:${percent(day.total)}">${segments}</div><span class="chart-x ${labelClass}">${esc(label)}</span></div>`;
  }).join("");
  const used = CHART_KINDS.filter((kind) => days.some((day) => day.counts[kind]));
  const legend = used.length ? `<div class="legend">${used.map((kind) => `<span class="k-${kind}"><i></i>${esc(WATCH_LABELS[kind])}</span>`).join("")}</div>` : "";
  const total = days.reduce((sum, day) => sum + day.total, 0);
  return `${legend}<div class="chart" role="img" aria-label="${total} announcements in the last ${days.length} days"><div class="chart-plot">${ticks.join("")}<div class="chart-cols">${columns}</div></div>${total === 0 ? '<p class="chart-empty muted small">No announcements in the last 14 days yet.</p>' : ""}</div>`;
}

function sparkline(values) {
  if (values.length < 2) return "";
  const max = Math.max(1, ...values);
  const points = values.map((value, index) => `${(index / (values.length - 1)) * 100},${28 - (value / max) * 24}`).join(" ");
  return `<svg class="spark" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true"><polyline points="${points}"/></svg>`;
}

function meter(value, total, tone = "") {
  const ratio = total ? Math.max(0, Math.min(1, value / total)) : 0;
  return `<div class="meter ${tone}"><span style="width:${(ratio * 100).toFixed(1)}%"></span></div>`;
}

function rateCard(summary) {
  const { limit, remaining, resetAt } = summary.rate;
  if (!summary.hasToken) {
    return `<div class="kpi warn"><div class="label">GitHub API</div><div class="value">60<span class="unit">/h</span></div><div class="meta">No token. Set GITHUB_TOKEN for 5,000/h</div></div>`;
  }
  if (remaining === null) {
    return `<div class="kpi"><div class="label">GitHub API</div><div class="value">–</div><div class="meta">Shown after the first check</div></div>`;
  }
  const low = limit && remaining / limit < 0.1;
  return `<div class="kpi${low ? " warn" : ""}"><div class="label">GitHub API left</div><div class="value" data-live="rateRemaining">${num(remaining)}</div>${meter(remaining, limit, low ? "warn" : "")}<div class="meta">of ${num(limit)} · resets ${time(resetAt)}</div></div>`;
}

function overviewPage(data, ctx) {
  const { summary } = ctx;
  const spark = sparkline(data.days.map((day) => day.total));
  const kpis = `
  <section class="kpis">
    <div class="kpi"><div class="label">Servers</div><div class="value" data-live="servers">${num(summary.servers)}</div><div class="meta">${summary.serversThisWeek ? `<span class="up">+${num(summary.serversThisWeek)}</span> this week` : "No new servers this week"}</div></div>
    <div class="kpi"><div class="label">Repositories</div><div class="value" data-live="repositories">${num(summary.repositories)}</div><div class="meta"><span data-live="watches">${num(summary.watches)}</span> watches</div></div>
    <div class="kpi${summary.failing ? " bad" : ""}"><div class="label">Failing watches</div><div class="value" data-live="failing">${num(summary.failing)}</div><div class="meta">${summary.failing ? '<a href="/admin/watches?status=failing">See which</a>' : "Everything is working"}</div></div>
    <div class="kpi"><div class="label">Announcements</div><div class="value" data-live="announcements24h">${num(summary.announcements24h)}</div><div class="meta">last 24 h · ${num(summary.announcements7d)} this week</div>${spark}</div>
    ${rateCard(summary)}
    <div class="kpi"><div class="label">Last check</div><div class="value small-value" data-live-time="lastCheckAt">${summary.lastCheckAt ? esc(ago(summary.lastCheckAt)) : "–"}</div><div class="meta">every ${esc(duration(summary.pollIntervalMs))} · next ${time(summary.nextCheckAt, "soon")}</div></div>
  </section>`;
  const types = data.watchTypes.length
    ? `<ul class="bars">${data.watchTypes.map((item) => `<li>${badge(item.watch)}${meter(item.count, Math.max(...data.watchTypes.map((type) => type.count)), `k-${item.watch}`)}<span class="count">${num(item.count)}</span></li>`).join("")}</ul>`
    : emptyState("No watches yet.");
  const failing = data.failing.length
    ? `<ul class="list">${data.failing.slice(0, 6).map((watch) => `<li><div><a class="mono" href="https://github.com/${esc(watch.repository)}" rel="noreferrer" target="_blank">${esc(watch.repository)}</a> ${badge(watch.watch)}<div class="muted small">${esc(watch.guildName ?? watch.guildId)}</div></div><div class="error-text" title="${esc(watch.error)}">${esc(watch.error)}</div></li>`).join("")}</ul>${data.failing.length > 6 ? `<a class="more" href="/admin/watches?status=failing">All ${num(data.failing.length)} failing watches →</a>` : ""}`
    : `<div class="all-good">${icon("check")}<div><strong>All watches are working</strong><p class="muted small">Errors from GitHub or Discord would show up here.</p></div></div>`;
  const body = `${kpis}
  <section class="split">
    <div class="card"><div class="card-head"><h2>Announcements</h2><span class="muted small">last 14 days</span></div>${activityChart(data.days)}</div>
    <div class="card"><div class="card-head"><h2>Watch types</h2><a href="/admin/watches" class="small">All watches →</a></div>${types}</div>
  </section>
  <section class="split even">
    <div class="card"><div class="card-head"><h2>Recent activity</h2><a href="/admin/activity" class="small">Everything →</a></div>${feed(data.events, { compact: true })}</div>
    <div class="card"><div class="card-head"><h2>Needs attention</h2></div>${failing}</div>
  </section>`;
  return layout({
    title: "Overview",
    active: "overview",
    subtitle: `Up for <span data-live="uptime">${esc(duration(summary.uptimeMs))}</span> · ${statusPill(summary)}`,
    actions: actionButton({ action: "/admin/actions/check", csrf: ctx.csrf, back: ctx.path, label: "Check now", iconName: "refresh", kind: "primary" }),
    body,
    ctx,
  });
}

function toolbar({ placeholder, target, chips = [], chipName = null, active = "all" }) {
  return `<div class="toolbar">
    <label class="search">${icon("search")}<input type="search" placeholder="${esc(placeholder)}" data-filter="${esc(target)}" autocomplete="off"></label>
    ${chips.length ? `<div class="chips" data-chip-group="${esc(chipName)}" data-target="${esc(target)}">${chips.map((chip) => `<button type="button" class="chip${chip.value === active ? " active" : ""}" data-chip="${esc(chip.value)}">${esc(chip.label)}${chip.count !== undefined ? ` <span>${num(chip.count)}</span>` : ""}</button>`).join("")}</div>` : ""}
  </div>`;
}

const UPDATES_LABELS = { null: "Default", dm: "Owner DM", channel: "Channel", off: "Off" };

function serversPage(servers, ctx) {
  const rows = servers.map((server) => `
    <tr data-search="${esc(`${server.name} ${server.id} ${server.ownerName ?? ""}`.toLowerCase())}" data-state="${server.failing ? "failing" : server.watches ? "active" : "idle"}" data-href="/admin/servers/${esc(server.id)}">
      <td><a class="entity" href="/admin/servers/${esc(server.id)}">${avatar(server.iconUrl, server.name)}<span><strong>${esc(server.name)}</strong><span class="muted small mono">${esc(server.id)}</span></span></a></td>
      <td class="num">${num(server.memberCount)}</td>
      <td class="num">${server.watches ? `${num(server.watches)}${server.failing ? ` <span class="pill bad tiny">${num(server.failing)} failing</span>` : ""}` : '<span class="muted">0</span>'}</td>
      <td>${server.channelId ? `<span class="mono">#${esc(server.channelName ?? server.channelId)}</span>` : '<span class="muted">Not set</span>'}</td>
      <td>${esc(UPDATES_LABELS[server.updates] ?? server.updates)}</td>
      <td>${server.github ? `<span class="pill ok tiny"><i></i>${esc(server.github.account ?? "Connected")}</span>` : '<span class="muted">–</span>'}</td>
      <td>${time(server.joinedAt, "–")}</td>
    </tr>`).join("");
  const counts = {
    all: servers.length,
    active: servers.filter((server) => server.watches && !server.failing).length,
    failing: servers.filter((server) => server.failing).length,
    idle: servers.filter((server) => !server.watches).length,
  };
  const body = `<div class="card flush">
    ${toolbar({
      placeholder: "Search servers by name, ID or owner",
      target: "servers-table",
      chipName: "state",
      chips: [
        { value: "all", label: "All", count: counts.all },
        { value: "active", label: "Working", count: counts.active },
        { value: "failing", label: "With errors", count: counts.failing },
        { value: "idle", label: "No watches", count: counts.idle },
      ],
    })}
    ${servers.length ? `<div class="table-wrap"><table class="table clickable" id="servers-table">
      <thead><tr><th>Server</th><th class="num">Members</th><th class="num">Watches</th><th>Channel</th><th>Bot updates</th><th>GitHub</th><th>Joined</th></tr></thead>
      <tbody>${rows}</tbody></table><div class="no-results" hidden>No servers match.</div></div>` : emptyState("The bot isn't in any servers yet.")}
  </div>`;
  return layout({ title: "Servers", active: "servers", subtitle: `${num(servers.length)} servers · ${num(servers.reduce((sum, server) => sum + (server.memberCount ?? 0), 0))} members in total`, body, ctx });
}

function watchRows(watches, ctx, { showServer = true } = {}) {
  return watches.map((watch) => `
    <tr data-search="${esc(`${watch.repository} ${watch.guildName ?? ""} ${watch.guildId} ${watch.watch}`.toLowerCase())}" data-state="${watch.error ? "failing" : "ok"}" data-type="${esc(watch.watch)}">
      <td><a class="mono strong" href="https://github.com/${esc(watch.repository)}" rel="noreferrer" target="_blank">${esc(watch.repository)}</a></td>
      <td>${badge(watch.watch)}</td>
      ${showServer ? `<td><a href="/admin/servers/${esc(watch.guildId)}">${esc(watch.guildName ?? watch.guildId)}</a></td>` : ""}
      <td>${watch.settings.length ? `<div class="tags">${watch.settings.map((setting) => `<span class="tag">${esc(setting)}</span>`).join("")}</div>` : '<span class="muted">Defaults</span>'}</td>
      <td>${watch.error ? `<span class="status bad" title="${esc(watch.error)}">${icon("alert")}<span>${esc(watch.error.length > 90 ? `${watch.error.slice(0, 89)}…` : watch.error)}</span></span>` : `<span class="status ok">${icon("check")}<span>OK</span></span>`}</td>
      <td>${time(watch.checkedAt, "not yet")}</td>
      <td class="row-actions">${actionButton({ action: "/admin/actions/remove-watch", csrf: ctx.csrf, label: "Remove", iconName: "trash", kind: "ghost danger-text", small: true, fields: { id: watch.id, back: ctx.path }, confirm: `Remove the ${watch.watch} watch of ${watch.repository}${showServer ? ` in ${watch.guildName ?? watch.guildId}` : ""}? The server isn't told.` })}</td>
    </tr>`).join("");
}

function watchesPage(watches, ctx, { status = "all" } = {}) {
  const types = [...new Set(watches.map((watch) => watch.watch))];
  const failing = watches.filter((watch) => watch.error).length;
  const body = `<div class="card flush">
    ${toolbar({
      placeholder: "Search by repository or server",
      target: "watches-table",
      chipName: "filter",
      active: status === "failing" ? "failing" : "all",
      chips: [
        { value: "all", label: "All", count: watches.length },
        { value: "failing", label: "Failing", count: failing },
        ...types.map((type) => ({ value: `type:${type}`, label: WATCH_LABELS[type] ?? type, count: watches.filter((watch) => watch.watch === type).length })),
      ],
    })}
    ${watches.length ? `<div class="table-wrap"><table class="table" id="watches-table">
      <thead><tr><th>Repository</th><th>Watch</th><th>Server</th><th>Settings</th><th>Status</th><th>Checked</th><th></th></tr></thead>
      <tbody>${watchRows(watches, ctx)}</tbody></table><div class="no-results" hidden>No watches match.</div></div>` : emptyState("Nothing is being watched yet.", "Servers add repositories with /repo add.")}
  </div>`;
  return layout({
    title: "Watches",
    active: "watches",
    subtitle: `${num(watches.length)} watches · ${failing ? `<span class="bad-text">${num(failing)} failing</span>` : "all working"}`,
    actions: actionButton({ action: "/admin/actions/check", csrf: ctx.csrf, back: ctx.path, label: "Check now", iconName: "refresh" }),
    body,
    ctx,
  });
}

function serverPage(server, ctx) {
  const info = [
    ["Server ID", `<span class="mono">${esc(server.id)}</span>`],
    ["Owner", server.ownerId ? `${server.ownerName ? `${esc(server.ownerName)} ` : ""}<span class="muted mono small">${esc(server.ownerId)}</span>` : "–"],
    ["Members", num(server.memberCount)],
    ["Joined", time(server.joinedAt, "–")],
    ["Announcement channel", server.channelId ? `<span class="mono">#${esc(server.channelName ?? server.channelId)}</span>` : '<span class="muted">Not set</span>'],
    ["Bot updates", esc(UPDATES_LABELS[server.updates] ?? server.updates)],
    ["GitHub", server.github ? `Connected to <strong>${esc(server.github.account ?? "an account")}</strong> ${time(server.github.connectedAt)}` : "Shared bot access"],
  ];
  const actions = [
    server.github ? actionButton({ action: "/admin/actions/disconnect-github", csrf: ctx.csrf, label: "Disconnect GitHub", iconName: "unplug", fields: { id: server.id }, confirm: `Disconnect ${server.name}'s GitHub? Its private repositories stop working until someone reconnects.` }) : "",
    actionButton({ action: "/admin/actions/leave", csrf: ctx.csrf, label: "Leave server", iconName: "leave", kind: "danger", fields: { id: server.id }, confirm: `Make the bot leave ${server.name}? All of its settings and watches are deleted. This can't be undone.` }),
  ].join("");
  const body = `
  <a class="back" href="/admin/servers">${icon("back")}All servers</a>
  <section class="hero">
    ${avatar(server.iconUrl, server.name, "xl")}
    <div><h2>${esc(server.name)}</h2><div class="hero-meta"><span>${num(server.memberCount)} members</span><span>${num(server.watches)} watches</span><span>${num(server.repositories)} repositories</span>${server.failing ? `<span class="bad-text">${num(server.failing)} failing</span>` : ""}</div></div>
  </section>
  <section class="split">
    <div class="stack">
      <div class="card flush"><div class="card-head padded"><h2>Watches</h2></div>
        ${server.watchList.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Repository</th><th>Watch</th><th>Settings</th><th>Status</th><th>Checked</th><th></th></tr></thead><tbody>${watchRows(server.watchList, ctx, { showServer: false })}</tbody></table></div>` : emptyState("This server isn't watching anything.")}
      </div>
      <div class="card"><div class="card-head"><h2>Recent activity</h2><a href="/admin/activity" class="small">All activity →</a></div>${feed(server.events, { showServer: false })}</div>
    </div>
    <div class="card self-start"><div class="card-head"><h2>Details</h2></div><dl class="details">${info.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${value}</dd></div>`).join("")}</dl></div>
  </section>`;
  return layout({ title: server.name, active: "servers", actions, body, ctx });
}

function activityPage(events, ctx, { kind = "all", hasMore = false } = {}) {
  const filters = [
    ["all", "Everything"],
    ["announcements", "Announcements"],
    ["errors", "Errors"],
    ["servers", "Joins and leaves"],
    ["updates", "Updates"],
  ];
  const last = events.at(-1);
  const body = `<div class="card">
    <div class="chips spaced">${filters.map(([value, label]) => `<a class="chip${value === kind ? " active" : ""}" href="/admin/activity${value === "all" ? "" : `?kind=${value}`}">${esc(label)}</a>`).join("")}</div>
    ${feed(events)}
    ${hasMore && last ? `<a class="btn ghost more-btn" href="/admin/activity?${kind !== "all" ? `kind=${esc(kind)}&amp;` : ""}before=${esc(last.id)}">Older activity</a>` : ""}
  </div>`;
  return layout({ title: "Activity", active: "activity", subtitle: "Everything the bot announced and every server it joined or left, for the last 30 days", body, ctx });
}

function updatesPage(data, ctx, { values = {} } = {}) {
  const v = (name, fallback = "") => esc(values[name] ?? fallback);
  const selected = (name, value, fallback) => ((values[name] || fallback) === value ? " checked" : "");
  const dm = data.preview?.dm ?? {};
  const channel = data.preview?.channel ?? {};
  let status = "";
  if (data.status?.running) {
    const done = data.status.sent + data.status.failed + data.status.skipped;
    status = `<div class="notice info" data-reload="5">${icon("send")}<span><strong>Sending…</strong> ${num(done)} of ${num(data.status.total)} servers done. This page refreshes on its own.</span></div>`;
  }
  const history = data.history.length
    ? `<div class="table-wrap"><table class="table"><thead><tr><th>Sent</th><th>Message</th><th>To</th><th class="num">Delivered</th><th class="num">Failed</th><th class="num">Skipped</th></tr></thead><tbody>${data.history.map((item) => `
      <tr><td>${time(item.started_at)}<div class="muted small">${esc(item.startedByName ?? item.started_by ?? "")}</div></td>
      <td><strong>${esc(item.title ?? "")}</strong><div class="muted small clamp">${esc(item.excerpt ?? "")}</div></td>
      <td>${esc(item.target === "channel" ? "Channels" : "Owner DMs")} · ${esc(item.style === "embed" ? "Embed" : "Text")}</td>
      <td class="num">${num(item.sent)}</td><td class="num${item.failed ? " bad-text" : ""}">${num(item.failed)}</td><td class="num">${num(item.skipped)}</td></tr>`).join("")}</tbody></table></div>`
    : emptyState("No updates sent yet.");
  const body = `${status}
  <section class="composer">
    <form class="card" method="post" action="/admin/updates" id="composer">
      ${csrfField(ctx.csrf)}
      <div class="field"><span class="field-label">Send to</span>
        <div class="segmented">
          <label><input type="radio" name="send_to" value="dm"${selected("send_to", "dm", "dm")}><span><strong>Owners' DMs</strong><small>${plural(dm.ownerDms, "person", "people")}</small></span></label>
          <label><input type="radio" name="send_to" value="channel"${selected("send_to", "channel", "dm")}><span><strong>Announcement channels</strong><small>${plural(channel.channels, "channel")}${channel.ownerDms ? ` + ${plural(channel.ownerDms, "DM")}` : ""}</small></span></label>
        </div>
      </div>
      <div class="field"><span class="field-label">Style</span>
        <div class="segmented two">
          <label><input type="radio" name="style" value="text"${selected("style", "text", "text")}><span><strong>Normal message</strong></span></label>
          <label><input type="radio" name="style" value="embed"${selected("style", "embed", "text")}><span><strong>Embed</strong></span></label>
        </div>
      </div>
      <label class="field"><span class="field-label">Title <small>optional</small></span><input type="text" name="title" maxlength="200" value="${v("title")}" placeholder="New: issues and pull requests"></label>
      <label class="field"><span class="field-label">Message <small data-counter="message">Markdown works · mentions never ping</small></span><textarea name="message" maxlength="4000" required placeholder="What's new?">${v("message")}</textarea></label>
      <div class="row2">
        <label class="field" data-embed-only><span class="field-label">Embed colour</span><span class="color-field"><input type="color" value="${esc(/^#[0-9a-f]{6}$/i.test(values.color ?? "") ? values.color : "#5865f2")}" data-color-picker><input type="text" name="color" maxlength="7" value="${v("color")}" placeholder="#5865F2"></span></label>
        <label class="field"><span class="field-label">Image link <small>optional</small></span><input type="url" name="image" maxlength="1000" value="${v("image")}" placeholder="https://…"></label>
      </div>
      <p class="muted small">${num(data.servers)} servers${dm.off ? ` · ${num(dm.off)} opted out` : ""}. Each person gets one copy, about one per second. Servers can change this with <span class="mono">/channel updates</span>.</p>
      <div class="composer-actions">
        <button type="submit" name="action" value="test" class="btn" formnovalidate>${icon("send")}<span>Send test to ${data.owners === 1 ? "me" : `${num(data.owners)} owners`}</span></button>
        <label class="confirm"><input type="checkbox" name="confirm" value="yes"> I'm sure</label>
        <button type="submit" name="action" value="send" class="btn primary"${data.status?.running ? " disabled" : ""}>${icon("updates")}<span>Send to all servers</span></button>
      </div>
    </form>
    <div class="card preview-card">
      <div class="card-head"><h2>Preview</h2><span class="muted small">Roughly how it looks in Discord</span></div>
      <div class="discord" data-preview data-bot-name="${esc(ctx.summary.bot.name)}">
        <div class="msg">
          ${avatar(ctx.summary.bot.avatarUrl, ctx.summary.bot.name, "md")}
          <div class="msg-body">
            <div class="msg-head"><strong>${esc(ctx.summary.bot.name)}</strong><span class="app-tag">APP</span><span class="msg-time">Today</span></div>
            <div class="msg-content" data-preview-content><p class="muted">Start typing to see a preview.</p></div>
          </div>
        </div>
      </div>
    </div>
  </section>
  <div class="card flush"><div class="card-head padded"><h2>Sent updates</h2></div>${history}</div>`;
  return layout({ title: "Updates", active: "updates", subtitle: "Send news about the bot to every server", body, ctx });
}

function logsPage(ctx, { level }) {
  const levels = [["all", "All"], ["trace", "Trace"], ["debug", "Debug"], ["info", "Info"], ["warn", "Warnings"], ["error", "Errors"]];
  const body = `<div class="card flush logs-card">
    <div class="toolbar">
      <label class="search">${icon("search")}<input type="search" placeholder="Search the log" data-log-search autocomplete="off"></label>
      <div class="chips" data-log-levels>${levels.map(([value, label]) => `<button type="button" class="chip${value === "all" ? " active" : ""}" data-level="${value}">${label}</button>`).join("")}</div>
      <div class="log-controls">
        <button type="button" class="btn sm" data-log-pause>${icon("pause")}<span>Pause</span></button>
        <button type="button" class="btn sm" data-log-bottom>${icon("down")}<span>Latest</span></button>
      </div>
    </div>
    <div class="logview" data-logview><div class="log-empty muted">Loading…</div></div>
    <div class="log-foot muted small"><span data-log-count></span><span>Showing what the bot printed since it started (up to 1,000 lines) at log level <strong>${esc(level)}</strong>. Set <span class="mono">LOG_LEVEL</span> to change it.</span></div>
  </div>`;
  return layout({ title: "Logs", active: "logs", subtitle: "Live, like the console on your host", body, ctx });
}

function systemPage(data, ctx) {
  const { summary } = ctx;
  const stateIcon = { ok: "check", warn: "alert", off: "lock" };
  const checks = data.checks.map((check) => `<li class="check ${check.state}">${icon(stateIcon[check.state] ?? "check")}<div><strong>${esc(check.label)}</strong><span class="muted small">${esc(check.detail)}</span></div></li>`).join("");
  const row = (label, value) => `<div><dt>${esc(label)}</dt><dd>${value}</dd></div>`;
  const rate = summary.rate;
  const body = `<section class="split even">
    <div class="card"><div class="card-head"><h2>Health</h2>${statusPill(summary)}</div>
      <dl class="details">
        ${row("Discord connection", summary.online ? `Connected${summary.ping !== null ? ` · <span data-live="ping">${summary.ping} ms</span>` : ""}` : '<span class="bad-text">Disconnected</span>')}
        ${row("Uptime", `<span data-live="uptime">${esc(duration(summary.uptimeMs))}</span>`)}
        ${row("Last check", `${time(summary.lastCheckAt)} · every ${esc(duration(data.pollIntervalSeconds * 1000))}`)}
        ${row("Memory", `${esc(bytes(data.memory.rss))} <span class="muted small">(${esc(bytes(data.memory.heapUsed))} heap)</span>`)}
        ${row("Database", esc(bytes(data.databaseBytes)))}
        ${row("Log level", `<span class="mono">${esc(data.logLevel)}</span>`)}
      </dl>
    </div>
    <div class="card"><div class="card-head"><h2>GitHub API</h2></div>
      ${!summary.hasToken
        ? `<p>No <span class="mono">GITHUB_TOKEN</span> is set, so the bot gets 60 requests an hour, shared with everything on the host's IP address.</p>`
        : rate.remaining === null
          ? '<p class="muted">Shown after the first check.</p>'
          : `<div class="big-meter"><div><span class="value">${num(rate.remaining)}</span><span class="muted"> of ${num(rate.limit)} left</span></div>${meter(rate.remaining, rate.limit, rate.limit && rate.remaining / rate.limit < 0.1 ? "warn" : "")}<p class="muted small">Resets ${time(rate.resetAt)}. Servers connected with /github connect use their own limit.</p></div>`}
      <dl class="details">
        ${row("Bot version", `${esc(data.versions.bot ?? "?")}${data.versions.commit ? ` <span class="muted mono small">${esc(data.versions.commit)}</span>` : ""}`)}
        ${row("Node.js", `<span class="mono">${esc(data.versions.node)}</span>`)}
        ${row("discord.js", `<span class="mono">${esc(data.versions.discordjs ?? "?")}</span>`)}
        ${row("Platform", `<span class="mono">${esc(data.platform)}</span>`)}
      </dl>
    </div>
  </section>
  <div class="card"><div class="card-head"><h2>Configuration</h2><span class="muted small">From .env or the host's Startup variables</span></div><ul class="checks">${checks}</ul></div>`;
  return layout({
    title: "System",
    active: "system",
    actions: actionButton({ action: "/admin/actions/check", csrf: ctx.csrf, back: ctx.path, label: "Check now", iconName: "refresh" }),
    body,
    ctx,
  });
}

function loginPage({ botName = "GitHub Releases", avatarUrl = null, error = null, locked = false }) {
  return `${head(`Sign in · ${botName}`)}
<body class="login-body">
<main class="login">
  <div class="login-card">
    ${avatar(avatarUrl, botName, "xl")}
    <h1>${esc(botName)}</h1>
    <p class="muted">Admin dashboard</p>
    ${error ? `<div class="notice bad">${icon("alert")}<span>${esc(error)}</span></div>` : ""}
    <form method="post" action="/admin/login">
      <label class="field"><span class="field-label">Password</span><input type="password" name="password" autocomplete="current-password" required autofocus${locked ? " disabled" : ""}></label>
      <button type="submit" class="btn primary wide"${locked ? " disabled" : ""}>${icon("lock")}<span>Sign in</span></button>
    </form>
    <p class="muted small">The password is <span class="mono">DASHBOARD_PASSWORD</span> in the bot's settings.</p>
  </div>
</main>
</body>
</html>`;
}

function notFoundPage(ctx) {
  return layout({ title: "Not found", active: "", body: emptyState("That page doesn't exist.", '<a href="/admin">Back to the overview</a>'), ctx });
}

module.exports = {
  esc,
  ago,
  overviewPage,
  serversPage,
  serverPage,
  watchesPage,
  activityPage,
  updatesPage,
  logsPage,
  systemPage,
  loginPage,
  notFoundPage,
  KIND_LABELS,
};

// HTML for the public site: the home page, Terms and Privacy, and small
// message pages. Everything shown is escaped with esc(). Nothing private.
const { esc } = require("./markdown");

const ASSET_VERSION = "3";

const ICONS = {
  releases: '<path d="M21 8 12 3 3 8l9 5 9-5Z"/><path d="M3 8v8l9 5 9-5V8M12 13v8"/>',
  tags: '<path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9-9-9Z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
  commits: '<circle cx="12" cy="12" r="3.5"/><path d="M2 12h6.5M15.5 12H22"/>',
  deployments: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  issues: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/>',
  pulls: '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="17" r="2"/><path d="M6 7v10M6 9c0 5 4 8 10 8"/>',
  stars: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L12 3Z"/>',
  ping: '<circle cx="12" cy="12" r="4"/><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8"/>',
  filter: '<path d="M3 5h18l-7 8v6l-4 2v-8L3 5Z"/>',
  thread: '<path d="M4 5h16v11H9l-5 4V5Z"/><path d="M8 9h8M8 12h5"/>',
  dm: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
  digest: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  palette: '<path d="M12 3a9 9 0 1 0 0 18c1.2 0 2-.8 2-1.8 0-.5-.2-.9-.5-1.3-.3-.3-.5-.8-.5-1.3 0-1 .8-1.6 1.8-1.6H17a4 4 0 0 0 4-4C21 6.6 17 3 12 3Z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10" cy="7" r="1"/><circle cx="15" cy="7" r="1"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  code: '<path d="m8 8-4 4 4 4M16 8l4 4-4 4M14 5l-4 14"/>',
  heart: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z"/>',
  chat: '<path d="M4 5h16v11H9l-5 4V5Z"/>',
  check: '<path d="M5 12.5 9.5 17 19 7.5"/>',
  alert: '<path d="M12 3 21.5 20h-19L12 3Z"/><path d="M12 10v4M12 17.5h.01"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  back: '<path d="m15 18-6-6 6-6"/>',
  shield: '<path d="M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6l-8-3Z"/><path d="m9 12 2 2 4-4"/>',
  login: '<path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M10 16l4-4-4-4M14 12H3"/>',
  logout: '<path d="M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4M16 16l4-4-4-4M20 12H9"/>',
  settings: '<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  hash: '<path d="M5 9h15M4 15h15M10 3 8 21M16 3l-2 18"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
};

function icon(name) {
  return `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] ?? ""}</svg>`;
}

function num(value) {
  return Number.isFinite(Number(value)) ? Number(value).toLocaleString("en-US") : "–";
}

function ago(timestamp, now = Date.now()) {
  if (!timestamp) return "not yet";
  const seconds = Math.max(0, Math.round((now - timestamp) / 1000));
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)} h ago`;
  return `${Math.round(seconds / 86400)} d ago`;
}

function duration(ms) {
  const minutes = Math.floor((ms ?? 0) / 60000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  return days > 0 ? `${days}d ${hours}h` : hours > 0 ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}

function avatar(url, name, className = "") {
  if (url) {
    return `<img class="avatar ${className}" src="${esc(url)}" alt="" width="40" height="40">`;
  }
  const initials = String(name ?? "?").split(/\s+/).filter(Boolean).slice(0, 2).map((word) => [...word][0]).join("").toUpperCase();
  return `<span class="avatar initials ${className}" aria-hidden="true">${esc(initials || "?")}</span>`;
}

function linkButton(label, url, { kind = "", iconName = null, external = true } = {}) {
  if (!url) return "";
  return `<a class="btn ${kind}" href="${esc(url)}"${external ? ' rel="noreferrer" target="_blank"' : ""}>${iconName ? icon(iconName) : ""}<span>${esc(label)}</span></a>`;
}

function head({ title, description, data, path = "/", noindex = false }) {
  const canonical = data.publicUrl && path ? `${data.publicUrl}${path}` : null;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="theme-color" content="#0c0e13">
${noindex ? '<meta name="robots" content="noindex">\n' : ""}<meta property="og:type" content="website">
<meta property="og:site_name" content="${esc(data.botName)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
${canonical ? `<meta property="og:url" content="${esc(canonical)}">\n<link rel="canonical" href="${esc(canonical)}">` : ""}
${data.avatarUrl ? `<meta property="og:image" content="${esc(data.avatarUrl)}">\n<link rel="icon" href="${esc(data.avatarUrl)}">` : ""}
<meta name="twitter:card" content="summary">
<link rel="stylesheet" href="/assets/site.css?v=${ASSET_VERSION}">
</head>`;
}

function nav(data, { home = false } = {}) {
  const anchor = (id) => (home ? `#${id}` : `/#${id}`);
  return `<header class="topbar">
  <div class="wrap topbar-inner">
    <a class="logo" href="/">${avatar(data.avatarUrl, data.botName, "sm")}<span>${esc(data.botName)}</span></a>
    <nav class="links" aria-label="Sections">
      <a href="${anchor("features")}">Features</a>
      <a href="${anchor("how")}">How it works</a>
      <a href="${anchor("commands")}">Commands</a>
      <a href="${anchor("faq")}">FAQ</a>
    </nav>
    <div class="topbar-actions">
      ${linkButton("Source", data.sourceUrl, { kind: "ghost hide-sm", iconName: "code" })}
      ${linkButton("Dashboard", data.dashboardUrl, { kind: "", iconName: "settings", external: false })}
      ${linkButton("Add to Discord", data.inviteUrl, { kind: "primary", iconName: "plus" })}
    </div>
  </div>
</header>`;
}

function footer(data) {
  const links = [
    data.inviteUrl ? `<a href="${esc(data.inviteUrl)}" rel="noreferrer" target="_blank">Add to Discord</a>` : "",
    data.supportUrl ? `<a href="${esc(data.supportUrl)}" rel="noreferrer" target="_blank">Support server</a>` : "",
    data.voteUrl ? `<a href="${esc(data.voteUrl)}" rel="noreferrer" target="_blank">Vote</a>` : "",
    data.sourceUrl ? `<a href="${esc(data.sourceUrl)}" rel="noreferrer" target="_blank">Source code</a>` : "",
    `<a href="/terms">Terms</a>`,
    `<a href="/privacy">Privacy</a>`,
  ].filter(Boolean).join("");
  return `<footer class="footer">
  <div class="wrap footer-inner">
    <div class="footer-brand">${avatar(data.avatarUrl, data.botName, "sm")}<div><strong>${esc(data.botName)}</strong><span>Free and open source. Not affiliated with GitHub or Discord.</span></div></div>
    <nav class="footer-links" aria-label="Links">${links}</nav>
  </div>
</footer>`;
}

function page({ title, description, data, path, body, home = false, bodyClass = "", noindex = false }) {
  return `${head({ title, description, data, path, noindex })}
<body${bodyClass ? ` class="${bodyClass}"` : ""}>
${nav(data, { home })}
<main>
${body}
</main>
${footer(data)}
</body>
</html>`;
}

/** A mock Discord message showing what a release announcement looks like. */
function discordPreview(data) {
  return `<figure class="discord" aria-label="Example of a release announcement in Discord">
  <div class="discord-bar"><span class="hash">#</span> releases</div>
  <div class="discord-msg">
    ${avatar(data.avatarUrl, data.botName, "md")}
    <div class="discord-body">
      <div class="discord-head"><strong>${esc(data.botName)}</strong><span class="app-tag">APP</span><span class="discord-time">Today at 14:02</span></div>
      <div class="discord-text"><span class="mention">@Release pings</span></div>
      <div class="discord-card k-releases">
        <div class="dc-sub">acme/launchpad</div>
        <div class="dc-title">acme/launchpad v2.4.0</div>
        <div class="dc-sub">New release · published 2 minutes ago</div>
        <hr>
        <div class="dc-notes">
          <strong>What's new</strong>
          <ul>
            <li>Starts twice as fast on every platform</li>
            <li>New <code>launch --watch</code> flag</li>
            <li>Fixed config files on Windows</li>
          </ul>
        </div>
        <div class="dc-buttons">
          <span class="dc-btn">View on GitHub ${icon("external")}</span>
          <span class="dc-btn">launchpad-linux.tar.gz ${icon("external")}</span>
          <span class="dc-btn">launchpad-macos.zip ${icon("external")}</span>
        </div>
      </div>
    </div>
  </div>
</figure>`;
}

const WATCHES = [
  ["releases", "Releases", "Release notes, a pre-release label, and a download button for each file.", ["Release notes", "Pre-releases", "Download buttons", "Edits update the post"]],
  ["deployments", "Deployments", "Website and app deploys as they go live, with what changed."],
  ["tags", "Tags", "New tags, with a link to the code and a download of the source."],
  ["commits", "Commits", "New pushes to a branch, grouped in one post, with a compare link."],
  ["issues", "Issues", "New issues as they're opened, optionally only with certain labels."],
  ["pulls", "Merged pull requests", "Pull requests as soon as they're merged."],
  ["stars", "Star milestones", "A post when the repository reaches 10, 100, 1,000 stars and more."],
];

const EXTRAS = [
  ["ping", "Role pings", "Ping a role of your choice, never @everyone by surprise."],
  ["filter", "Filters", "Only tags that match a pattern, issues with certain labels, no bot commits, or only releases with files."],
  ["thread", "Threads", "Open a thread on each announcement to talk about it."],
  ["dm", "Direct messages", "Send a watch to your DMs instead of a channel."],
  ["digest", "Daily or weekly digests", "One summary post instead of many for busy repositories."],
  ["palette", "Your style", "Your own colour, title, and short or full release notes."],
  ["refresh", "Stays up to date", "Edited release notes and new files update the post."],
  ["lock", "Private repositories", "Connect your own GitHub with /github connect, for only the repositories you pick."],
];

const CHART_KINDS = ["releases", "deployments", "tags", "commits", "issues", "pulls", "stars", "digest"];
const KIND_LABELS = { releases: "Releases", deployments: "Deployments", tags: "Tags", commits: "Commits", issues: "Issues", pulls: "Pull requests", stars: "Stars", digest: "Digests" };

function activityChart(days) {
  const total = days.reduce((sum, day) => sum + day.total, 0);
  if (total === 0) return "";
  const max = Math.max(1, ...days.map((day) => day.total));
  const columns = days.map((day, index) => {
    const label = new Date(day.date).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
    const kinds = CHART_KINDS.filter((kind) => day.counts[kind]);
    const tooltip = `${label}: ${day.total} announcement${day.total === 1 ? "" : "s"}`;
    const segments = kinds.map((kind) => `<i class="k-${kind}" style="flex:${day.counts[kind]} 1 0"></i>`).join("");
    const show = (days.length - 1 - index) % 3 === 0;
    return `<div class="bar-col" title="${esc(tooltip)}"><div class="bar" style="height:${((day.total / max) * 100).toFixed(1)}%">${segments}</div>${show ? `<span>${esc(label)}</span>` : ""}</div>`;
  }).join("");
  const used = CHART_KINDS.filter((kind) => days.some((day) => day.counts[kind]));
  return `<div class="panel chart-panel">
    <div class="panel-head"><h3>Announcements, last 14 days</h3><span class="muted">${num(total)} in total</span></div>
    <div class="bars" role="img" aria-label="${num(total)} announcements in the last 14 days">${columns}</div>
    <div class="legend">${used.map((kind) => `<span class="k-${kind}"><i></i>${esc(KIND_LABELS[kind])}</span>`).join("")}</div>
  </div>`;
}

function homePage(data, now = Date.now()) {
  const minutes = Math.max(1, Math.round((data.pollIntervalMs ?? 300_000) / 60000));
  const online = Boolean(data.online) && Boolean(data.lastCheckAt) && now - data.lastCheckAt < 3 * (data.pollIntervalMs ?? 300_000);
  const status = online
    ? `<span class="pill ok"><span class="dot"></span>Online · checked ${esc(ago(data.lastCheckAt, now))}</span>`
    : `<span class="pill warn"><span class="dot"></span>${data.lastCheckAt ? `Last check ${esc(ago(data.lastCheckAt, now))}` : "Starting up"}</span>`;
  const stats = [
    ["Servers", num(data.servers)],
    ["Repositories watched", num(data.repositories)],
    ["Announcements this week", num(data.announcements7d)],
    ["Uptime", esc(duration(data.uptimeMs))],
  ];
  const chart = activityChart(data.days ?? []);
  const commands = (data.commands ?? []).map(([name, description]) => `<li><code>/${esc(name)}</code><span>${esc(description)}</span></li>`).join("");
  const faq = [
    ["Is it free?", `Yes. ${esc(data.botName)} is free and open source${data.sourceUrl ? `, and you can <a href="${esc(data.sourceUrl)}" rel="noreferrer" target="_blank">read the code or host it yourself</a>` : ""}.`],
    ["How quickly are things posted?", `The bot checks every repository every ${minutes} minute${minutes === 1 ? "" : "s"}, so a new release shows up within about ${minutes} minute${minutes === 1 ? "" : "s"}.`],
    ["Can it watch private repositories?", "Yes. A server manager runs <code>/github connect</code> and installs a read-only GitHub App on only the repositories they choose. Other servers can never see them."],
    ["Who can set it up?", `People with the Manage Server permission, with slash commands${data.dashboardUrl ? ` or the <a href="${esc(data.dashboardUrl)}">web dashboard</a> (sign in with Discord)` : ""}. Anyone can use <code>/latest</code> to look up a repository's newest release; only they see the answer.`],
    ["Will it ping everyone?", "No. It only pings a role if you pick one for a watch, and never @everyone or @here."],
    ["What does it store?", 'Only what it needs: channel and role IDs, the repositories you watch and their settings, and what it already announced. It doesn\'t read your messages. See the <a href="/privacy">Privacy Policy</a>.'],
    ["Does it send other messages?", "Very rarely, news about the bot itself, such as new features. Server managers choose where these go, or turn them off, with <code>/channel updates</code>."],
  ];
  const body = `
<section class="hero">
  <div class="wrap hero-grid">
    <div class="hero-copy">
      ${status}
      <h1>GitHub releases, posted in your Discord.</h1>
      <p class="lead">Watch any repository and get a clean post with release notes and download buttons as soon as something ships. Releases, deployments, commits, issues, pull requests and more.</p>
      <div class="cta">
        ${linkButton("Add to Discord", data.inviteUrl, { kind: "primary lg", iconName: "plus" })}
        ${data.dashboardUrl ? linkButton("Open the dashboard", data.dashboardUrl, { kind: "lg", iconName: "settings", external: false }) : '<a class="btn lg" href="#how"><span>See how it works</span></a>'}
      </div>
      <ul class="ticks">
        <li>${icon("check")}Free</li>
        <li>${icon("check")}Set up in a minute</li>
        <li>${icon("check")}No GitHub account needed</li>
      </ul>
    </div>
    ${discordPreview(data)}
  </div>
</section>

<section class="live">
  <div class="wrap">
    <div class="stats">${stats.map(([label, value]) => `<div class="stat"><div class="stat-value">${value}</div><div class="stat-label">${esc(label)}</div></div>`).join("")}</div>
    ${chart}
  </div>
</section>

<section class="section" id="features">
  <div class="wrap">
    <div class="section-head"><p class="eyebrow">Features</p><h2>Everything a repository does</h2><p class="muted">Pick one or several for each repository. Each kind gets its own clear post.</p></div>
    <div class="watch-grid">${WATCHES.map(([kind, title, text, tags]) => `<div class="watch k-${kind}"><span class="watch-icon">${icon(kind)}</span><h3>${esc(title)}</h3><p>${esc(text)}</p>${tags ? `<div class="watch-tags">${tags.map((tag) => `<span>${esc(tag)}</span>`).join("")}</div>` : ""}</div>`).join("")}</div>
    <div class="extras">${EXTRAS.map(([iconName, title, text]) => `<div class="extra">${icon(iconName)}<div><h3>${esc(title)}</h3><p>${esc(text)}</p></div></div>`).join("")}</div>
  </div>
</section>

<section class="section alt" id="how">
  <div class="wrap">
    <div class="section-head"><p class="eyebrow">How it works</p><h2>Three steps, about a minute</h2></div>
    <ol class="steps">
      <li><span class="step-num">1</span><h3>Add the bot</h3><p>Invite ${esc(data.botName)} to your server. It only asks for what posting needs.</p>${linkButton("Add to Discord", data.inviteUrl, { kind: "primary sm", iconName: "plus" })}</li>
      <li><span class="step-num">2</span><h3>Pick a channel</h3><p>Choose where announcements go${data.dashboardUrl ? ", in Discord or on the dashboard" : ""}.</p><code class="cmd">/channel set <b>#releases</b></code></li>
      <li><span class="step-num">3</span><h3>Watch a repository</h3><p>Pick what to announce: releases, commits, deployments and more.</p>${data.dashboardUrl ? linkButton("Open the dashboard", data.dashboardUrl, { kind: "sm", iconName: "settings", external: false }) : '<code class="cmd">/repo add <b>owner/repo</b></code>'}</li>
    </ol>
  </div>
</section>

<section class="section" id="commands">
  <div class="wrap">
    <div class="section-head"><p class="eyebrow">Commands</p><h2>Slash commands</h2><p class="muted">Setup commands are only shown to people who can manage the server.</p></div>
    <ul class="commands">${commands}</ul>
  </div>
</section>

<section class="section alt" id="faq">
  <div class="wrap narrow">
    <div class="section-head"><p class="eyebrow">FAQ</p><h2>Questions</h2></div>
    <div class="faq">${faq.map(([question, answer]) => `<details><summary>${esc(question)}${icon("chevron")}</summary><p>${answer}</p></details>`).join("")}</div>
  </div>
</section>

<section class="final">
  <div class="wrap final-inner">
    <div><h2>Ready for your next release?</h2><p class="muted">Add ${esc(data.botName)} and never post a changelog by hand again.</p></div>
    <div class="cta">
      ${linkButton("Add to Discord", data.inviteUrl, { kind: "primary lg", iconName: "plus" })}
      ${linkButton("Support server", data.supportUrl, { kind: "lg", iconName: "chat" })}
      ${linkButton("Vote", data.voteUrl, { kind: "lg", iconName: "heart" })}
    </div>
  </div>
</section>`;
  return page({
    title: `${data.botName}: GitHub releases in Discord`,
    description: data.summary,
    data,
    path: "/",
    body,
    home: true,
  });
}

/** Terms of Service or Privacy Policy, from the repository's Markdown file. */
function documentPage(doc, data, path) {
  const [first, ...rest] = doc.html.split("\n");
  const updated = /^<p><em>Last updated/.test(first) ? first.replace(/<\/?(p|em)>/g, "") : null;
  const html = updated ? rest.join("\n") : doc.html;
  const toc = doc.headings.length > 2
    ? `<aside class="toc"><p class="eyebrow">On this page</p><ul>${doc.headings.map((heading) => `<li><a href="#${esc(heading.id)}">${esc(heading.text)}</a></li>`).join("")}</ul></aside>`
    : "";
  const body = `
<section class="doc-head">
  <div class="wrap narrow">
    <a class="back" href="/">${icon("back")}${esc(data.botName)}</a>
    <h1>${esc(doc.title ?? "")}</h1>
    ${updated ? `<p class="muted">${updated}</p>` : ""}
  </div>
</section>
<section class="doc">
  <div class="wrap doc-grid">
    ${toc}
    <article class="prose">${html}</article>
  </div>
</section>`;
  return page({ title: `${doc.title} · ${data.botName}`, description: `${doc.title} for the ${data.botName} Discord bot.`, data, path, body });
}

/** A small page with one message, such as the result of /github connect. */
function messagePage(title, message, { ok = true, botName = "GitHub Releases", avatarUrl = null, link = null } = {}) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)}</title>
<link rel="stylesheet" href="/assets/site.css?v=${ASSET_VERSION}">
</head>
<body class="center-body">
<main class="message-card">
  <span class="message-icon ${ok ? "ok" : "bad"}">${icon(ok ? "check" : "alert")}</span>
  <h1>${esc(title)}</h1>
  <p>${esc(message)}</p>
  ${link
    ? `<p class="message-actions"><a class="btn primary" href="${esc(link.href)}">${icon("back")}<span>${esc(link.label)}</span></a></p>`
    : `<p class="muted small">${ok ? "You can close this tab and go back to Discord." : "Go back to Discord and try again."}</p>`}
  <div class="message-foot">${avatar(avatarUrl, botName, "sm")}<span>${esc(botName)}</span></div>
</main>
</body>
</html>`;
}

function notFoundPage(data) {
  const body = `<section class="not-found"><div class="wrap narrow"><p class="eyebrow">404</p><h1>This page doesn't exist</h1><p class="muted">It may have moved, or the link has a typo.</p><a class="btn primary" href="/">${icon("back")}<span>Back to the home page</span></a></div></section>`;
  return page({ title: `Page not found · ${data.botName}`, description: "Page not found.", data, path: null, body, noindex: true });
}

module.exports = { homePage, documentPage, messagePage, notFoundPage, ago, duration, icon, avatar, footer, ASSET_VERSION };

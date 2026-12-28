// HTML for the public site: the home page, Terms and Privacy, and small
// message pages. Everything shown is escaped with esc(). Nothing private.
const { esc } = require("./markdown");
const { POSTS, REPO } = require("./posts");

const ASSET_VERSION = "14";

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
  pause: '<path d="M9 6v12M15 6v12"/>',
  play: '<path d="M8 5.5v13l10-6.5-10-6.5Z"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
};

function icon(name) {
  return `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] ?? ""}</svg>`;
}

function num(value) {
  return Number.isFinite(Number(value)) ? Number(value).toLocaleString("en-US") : "–";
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
<link rel="preload" href="/assets/onest.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/assets/site.css?v=${ASSET_VERSION}">
<script type="module" src="/assets/site.js?v=${ASSET_VERSION}"></script>
</head>`;
}

function sectionLinks(home) {
  const anchor = (id) => (home ? `#${id}` : `/#${id}`);
  return `<a href="${anchor("features")}">Features</a><a href="${anchor("how")}">How it works</a><a href="${anchor("commands")}">Commands</a><a href="${anchor("faq")}">FAQ</a><a href="/status">Status</a>`;
}

function addButton(data, { direct = false, kind = "primary", label = null } = {}) {
  if (!data.inviteUrl) return "";
  if (direct) {
    return linkButton(label ?? "Continue in Discord", data.authorizeUrl || data.inviteUrl, { kind, iconName: "plus" });
  }
  return linkButton(label ?? "Add to Discord", "/install", { kind, iconName: "plus", external: false });
}

function nav(data, { home = false } = {}) {
  const links = sectionLinks(home);
  return `<header class="topbar">
  <div class="wrap topbar-inner">
    <a class="logo" href="/">${avatar(data.avatarUrl, data.botName, "sm")}<span>${esc(data.botName)}</span></a>
    <nav class="links" aria-label="Sections">${links}</nav>
    <details class="menu">
      <summary class="btn ghost sm" aria-label="Menu">${icon("menu")}</summary>
      <nav class="menu-panel" aria-label="Sections">${links}</nav>
    </details>
    <div class="topbar-actions">
      ${linkButton("Source", data.sourceUrl, { kind: "ghost hide-sm", iconName: "code" })}
      ${data.dashboardUrl ? (home && !data.signedIn
        ? linkButton("Log In", "/dashboard/login", { kind: "ghost", iconName: "login", external: false })
        : linkButton("Dashboard", data.dashboardUrl, { kind: "ghost", iconName: "settings", external: false })) : ""}
      ${addButton(data, { direct: data.directAdd })}
    </div>
  </div>
</header>`;
}

function footer(data) {
  const links = [
    data.inviteUrl ? (data.directAdd
      ? `<a href="${esc(data.authorizeUrl || data.inviteUrl)}" rel="noreferrer" target="_blank">Continue in Discord</a>`
      : `<a href="/install">Add to Discord</a>`) : "",
    data.supportUrl ? `<a href="${esc(data.supportUrl)}" rel="noreferrer" target="_blank">Support server</a>` : "",
    data.voteUrl ? `<a href="${esc(data.voteUrl)}" rel="noreferrer" target="_blank">Vote</a>` : "",
    data.sourceUrl ? `<a href="${esc(data.sourceUrl)}" rel="noreferrer" target="_blank">Source code</a>` : "",
    `<a href="/status">Status</a>`,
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

/** One example announcement as it looks in Discord. `extra` goes under the card. */
function discordPost(data, kind, { ping = "", title = "", notes = "", extra = "" } = {}) {
  const post = POSTS[kind];
  const mention = ping || (post.ping ? `<div class="discord-text"><span class="mention">${post.ping}</span></div>` : "");
  const body = notes || (post.notes ? `<div class="dc-notes">${post.notes}</div>` : "");
  return `<div class="post k-${kind}">
    ${avatar(data.avatarUrl, data.botName, "md")}
    <div class="discord-body">
      <div class="discord-head"><strong>${esc(data.botName)}</strong><span class="app-tag">${data.verified ? icon("check") : ""}APP</span><time class="discord-time"></time></div>
      ${mention}
      <div class="discord-card">
        <div class="dc-sub">${REPO}</div>
        <div class="dc-title">${title || post.title}</div>
        <div class="dc-sub">${post.sub}</div>
        ${body}
        ${post.buttons ? `<div class="dc-buttons">${post.buttons.map((label) => `<span class="dc-btn">${label}${icon("external")}</span>`).join("")}</div>` : ""}
      </div>
      ${extra}
    </div>
  </div>`;
}

/** The channel in the hero, where example posts arrive one by one. */
function liveFeed(data) {
  const row = (kind) => `<li class="k-${kind}">${discordPost(data, kind)}</li>`;
  return `<figure class="feed" aria-label="Example announcements in a Discord channel">
  <div class="feed-window">
    <div class="discord-bar">${icon("hash")}project-updates<button class="feed-toggle" type="button" aria-label="Pause the example" hidden>${icon("pause")}${icon("play")}</button></div>
    <div class="feed-input">Message #project-updates</div>
  </div>
  <ol class="feed-list">${["commits", "pulls", "releases"].map(row).join("")}</ol>
  <template>${["deployments", "stars", "issues", "tags"].map(row).join("")}</template>
</figure>`;
}

const WATCHES = [
  ["releases", "Releases", "Release notes, a pre-release label, and a download button for each file."],
  ["deployments", "Deployments", "Website and app deploys as they go live, with what changed."],
  ["tags", "Tags", "New tags, with a link to the code and a download of the source."],
  ["commits", "Commits", "New pushes to a branch, grouped in one post, with a compare link."],
  ["issues", "Issues", "New issues as they're opened, optionally only with certain labels."],
  ["pulls", "Merged pull requests", "Pull requests as soon as they're merged."],
  ["stars", "Star milestones", "A post when the repository reaches 10, 100, 1,000 stars and more."],
];

/** Pick a kind, see its post. Plain radio buttons, so it needs no script. */
function kindPicker(data) {
  return `<div class="kinds">
    <fieldset class="kind-list"><legend class="sr-only">Show an example of</legend>${WATCHES.map(([kind, title], index) => `<label class="k-${kind}"><input type="radio" name="kind" value="${kind}"${index === 1 ? " checked" : ""}>${icon(kind)}<span>${esc(title)}</span></label>`).join("")}</fieldset>
    <div class="kind-posts">${WATCHES.map(([kind, , text]) => `<div class="kind-post" data-kind="${kind}"><p>${esc(text)}</p><div class="discord">${discordPost(data, kind)}</div></div>`).join("")}</div>
  </div>`;
}

/** Release notes that can shrink to their first lines. `open` is the part to show: "full" or "short". */
const foldingNotes = (open = null) => `<div class="dc-notes"><strong>What's new</strong><ul><li>Starts twice as fast on every platform</li></ul><div class="fold${open === "full" ? " open" : ""}" data-on="full"><div><ul><li>New <code>launch --watch</code> flag</li><li>Fixed config files on Windows</li></ul></div></div><div class="fold${open === "short" ? " open" : ""}" data-on="short"><div class="dc-sub">…see the full notes on GitHub</div></div></div>`;

const OPTIONS = [
  ["ping", "Ping a role", "Only a role you choose, never @everyone.", true],
  ["thread", "Open a thread", "A place to talk about each announcement.", true],
  ["title", "Use your own title", "With the repository, version or release name in it.", false],
  ["short", "Shorten the notes", "The first lines, with a link to the rest.", false],
];
const SWATCHES = [["Green", "#3fb950"], ["Blurple", "#6b78ff"], ["Pink", "#e26aa8"], ["Orange", "#f0883e"], ["Teal", "#2dbfa9"]];

/** Settings that change the example post next to them, also without a script. */
function customizer(data) {
  const preview = discordPost(data, "releases", {
    ping: '<div class="fold" data-on="ping"><div><div class="discord-text"><span class="mention">@Release pings</span></div></div></div>',
    title: '<span class="title-default">acme/launchpad v2.4.0</span><span class="title-own">Launchpad 2.4 is out!</span>',
    notes: foldingNotes(),
    extra: '<div class="fold" data-on="thread"><div><div class="dc-thread"><strong>acme/launchpad v2.4.0</strong><span>4 messages</span><p>The new watch flag is great</p></div></div></div>',
  });
  return `<div class="custom">
    <div class="options">
      ${OPTIONS.map(([id, title, text, on]) => `<label class="option"><span><strong>${esc(title)}</strong><small>${esc(text)}</small></span><input class="switch" type="checkbox" name="${id}"${on ? " checked" : ""}></label>`).join("")}
      <fieldset class="option swatches"><legend><strong>Colour</strong></legend>${SWATCHES.map(([name, colour], index) => `<input type="radio" name="colour" value="${name.toLowerCase()}" aria-label="${name}" style="--c:${colour}"${index === 0 ? " checked" : ""}>`).join("")}</fieldset>
    </div>
    <div class="discord">${preview}</div>
  </div>`;
}

const EXTRAS = [
  ["Filters", "Only tags that match a pattern, issues with certain labels, no bot commits, or only releases with files."],
  ["Daily or weekly digests", "One summary post instead of many for busy repositories."],
  ["Direct messages", "Send a watch to your DMs instead of a channel."],
  ["Posts stay up to date", "Edited release notes and new files update the post that's already there."],
  ["Private repositories", "Connect your own GitHub, for only the repositories you pick."],
];

const CHART_KINDS = ["releases", "deployments", "tags", "commits", "issues", "pulls", "stars", "digest"];
const KIND_LABELS = { releases: "Releases", deployments: "Deployments", tags: "Tags", commits: "Commits", issues: "Issues", pulls: "Pull requests", stars: "Stars", digest: "Digests" };

function activityChart(days) {
  const rows = Array.isArray(days) ? days : [];
  const total = rows.reduce((sum, day) => sum + day.total, 0);
  if (total === 0) {
    return `<div class="chart-empty"><strong>No announcements in the last 14 days</strong><p class="muted small">When a watched repository ships something, the days fill in here.</p></div>`;
  }
  const max = Math.max(1, ...rows.map((day) => day.total));
  const columns = rows.map((day, index) => {
    const label = new Date(day.date).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
    const kinds = CHART_KINDS.filter((kind) => day.counts[kind]);
    const tooltip = `${label}: ${day.total} announcement${day.total === 1 ? "" : "s"}`;
    const segments = kinds.map((kind) => `<i class="k-${kind}" style="flex:${day.counts[kind]} 1 0"></i>`).join("");
    const show = (rows.length - 1 - index) % 3 === 0;
    return `<div class="bar-col" data-tip="${esc(tooltip)}" style="--i:${index}"><div class="bar" style="height:${((day.total / max) * 100).toFixed(1)}%">${segments}</div>${show ? `<span>${esc(label)}</span>` : ""}</div>`;
  }).join("");
  const used = CHART_KINDS.filter((kind) => rows.some((day) => day.counts[kind]));
  return `<div class="chart">
    <div class="bars" role="img" aria-label="${num(total)} announcements in the last 14 days">${columns}</div>
    <div class="legend"><strong>Announcements, last 14 days</strong>${used.map((kind) => `<span class="k-${kind}"><i></i>${esc(KIND_LABELS[kind])}</span>`).join("")}</div>
  </div>`;
}

const counted = (value, one, many) => `<strong data-count>${num(value)}</strong> ${Number(value) === 1 ? one : many}`;

function homePage(data) {
  const minutes = Math.max(1, Math.round((data.pollIntervalMs ?? 300_000) / 60000));
  const chart = activityChart(data.days ?? []);
  const commands = (data.commands ?? []).map(([name, description]) => `<li><code>/${esc(name)}</code><span>${esc(description)}</span></li>`).join("");
  const faq = [
    ["Is it free?", `Yes. ${esc(data.botName)} is free and open source${data.sourceUrl ? `, and you can <a href="${esc(data.sourceUrl)}" rel="noreferrer" target="_blank">read the code or host it yourself</a>` : ""}.`],
    ["How quickly are things posted?", data.webhooks
      ? `Usually within a few seconds. GitHub tells the bot the moment something happens, and a check every ${minutes} minute${minutes === 1 ? "" : "s"} catches anything a notification misses.`
      : `The bot checks every repository every ${minutes} minute${minutes === 1 ? "" : "s"}, so a new release shows up within about ${minutes} minute${minutes === 1 ? "" : "s"}.`],
    ["Can it watch private repositories?", "Yes. A server manager runs <code>/github connect</code> and installs a read-only GitHub App on only the repositories they choose. Other servers can never see them."],
    ...(data.verified ? [["Is it a verified app?", "Yes. Discord has verified it, which is what the check mark next to its name in Discord means."]] : []),
    ["Who can set it up?", `People with the Manage Server permission, with slash commands${data.dashboardUrl ? ` or the <a href="${esc(data.dashboardUrl)}">web dashboard</a> (sign in with Discord)` : ""}. Anyone can use <code>/latest</code> to look up a repository's newest release; only they see the answer.`],
    ["Will it ping everyone?", "No. It only pings a role if you pick one for a watch, and never @everyone or @here."],
    ["Can I silence a repository without deleting it?", "Yes. <code>/repo pause</code> stops posts for one watch or a whole repository, and keeps the settings. <code>/repo resume</code> turns them back on. The next check posts what happened while it was paused. The dashboard has the same buttons."],
    ["What does it store?", 'Only what it needs: channel and role IDs, the repositories you watch and their settings, and what it already announced. It doesn\'t read your messages. See the <a href="/privacy">Privacy Policy</a>.'],
    ["Does it send other messages?", "Very rarely, news about the bot itself, such as new features. Server managers choose where these go, or turn them off, with <code>/channel updates</code>."],
  ];
  const body = `
<section class="hero">
  <div class="wrap hero-grid">
    <div class="hero-copy">
      <h1>${"GitHub releases, posted in your Discord.".split(" ").map((word, index) => `<span style="--i:${index}">${word}</span>`).join(" ")}</h1>
      <p class="lead">Watch any repository and get a clean post with release notes and download buttons as soon as something ships.</p>
      <div class="cta">
        ${addButton(data, { kind: "primary lg" })}
        ${data.dashboardUrl ? linkButton("Open the dashboard", data.dashboardUrl, { kind: "lg", iconName: "settings", external: false }) : '<a class="btn lg" href="#how"><span>See how it works</span></a>'}
      </div>
      <p class="hero-note">Free, set up in a minute, and you don't need a GitHub account.</p>
    </div>
    ${liveFeed(data)}
  </div>
</section>

<div class="wrap sections">
  <section class="live">
    <h2 class="tally">${counted(data.servers, "server follows", "servers follow")} ${counted(data.repositories, "repository", "repositories")}, with ${counted(data.announcements7d, "announcement", "announcements")} this week.</h2>
    ${chart}
    <p class="muted small">Live numbers from the bot, which has been up for ${esc(duration(data.uptimeMs))}.</p>
  </section>

  <section id="features">
    <div class="section-head"><h2>Follow the parts you care about</h2><p>Pick one or several for each repository. Each gets its own clear post.</p></div>
    ${kindPicker(data)}
  </section>

  <section id="settings">
    <div class="section-head"><h2>Make the post yours</h2><p>Every watch has its own settings. Try a few on this one.</p></div>
    ${customizer(data)}
    <dl class="extras">${EXTRAS.map(([title, text]) => `<div><dt>${esc(title)}</dt><dd>${esc(text)}</dd></div>`).join("")}</dl>
  </section>

  <section id="how">
    <div class="section-head"><h2>Three steps, about a minute</h2></div>
    <ol class="steps">
      <li><h3>Add the bot</h3><p>Invite ${esc(data.botName)} to your server. It only asks for what posting needs.</p>${addButton(data, { kind: "primary sm" })}</li>
      <li><h3>Pick a channel</h3><p>Choose where announcements go${data.dashboardUrl ? ", in Discord or on the dashboard" : ""}.</p><code class="cmd">/channel set <b>#releases</b></code></li>
      <li><h3>Watch a repository</h3><p>Pick what to announce: releases, commits, deployments and more.</p><code class="cmd">/repo add <b>owner/repo</b></code></li>
    </ol>
  </section>

  <section id="commands">
    <div class="section-head"><h2>Commands</h2><p>Setup commands are only shown to people who can manage the server.</p></div>
    <ul class="commands">${commands}</ul>
  </section>

  <section id="faq">
    <div class="section-head"><h2>Questions</h2></div>
    <div class="faq">${faq.map(([question, answer]) => `<details name="faq"><summary>${esc(question)}${icon("plus")}</summary><p>${answer}</p></details>`).join("")}</div>
  </section>

  <section class="final">
    <h2>Ready for your next release?</h2>
    <p>Add ${esc(data.botName)} and never post a changelog by hand again.</p>
    <div class="cta">
      ${addButton(data, { kind: "primary lg" })}
      ${linkButton("Support server", data.supportUrl, { kind: "lg", iconName: "chat" })}
      ${linkButton("Vote", data.voteUrl, { kind: "lg", iconName: "heart" })}
    </div>
  </section>
</div>`;
  return page({
    title: `${data.botName}: GitHub releases in Discord`,
    description: data.summary,
    data,
    path: "/",
    body,
    home: true,
  });
}

const PERMISSIONS = [
  ["View channels", "So it can see the channel you choose."],
  ["Send messages", "To post announcements there."],
  ["Embed links", "So a post can include the release link and download buttons."],
  ["Mention roles", "Only a role you pick for a watch. It never pings @everyone or @here."],
  ["Create and send in threads", "Only if you turn on a discussion thread under a post."],
];

/** Discord's authorize URL, with the server already chosen when `guildId` is one. */
function withGuild(inviteUrl, guildId) {
  if (!inviteUrl || !/^\d{17,20}$/.test(String(guildId ?? ""))) return inviteUrl || null;
  try {
    const url = new URL(inviteUrl);
    url.searchParams.set("guild_id", guildId);
    url.searchParams.set("disable_guild_select", "true");
    return url.toString();
  } catch {
    return inviteUrl;
  }
}

/**
 * The page Discord's Add App button opens when the app's install link is a
 * custom URL. The actual install still happens on Discord's own screen.
 */
function installPage(data, { guildId = null } = {}) {
  const authorizeUrl = withGuild(data.inviteUrl, guildId);
  const pageData = { ...data, authorizeUrl, directAdd: true };
  const locked = /^\d{17,20}$/.test(String(guildId ?? "")) && authorizeUrl !== data.inviteUrl;
  const body = `
<section class="install">
  <div class="wrap install-grid">
    <div>
      <a class="back" href="/">${icon("back")}${esc(data.botName)}</a>
      <h1>Add ${esc(data.botName)} to your server</h1>
      <p class="lead">GitHub releases, deployments, tags, commits and more, posted in Discord. Free, and you don't need a GitHub account for public repositories.</p>
      <div class="cta">
        ${authorizeUrl ? linkButton("Continue in Discord", authorizeUrl, { kind: "primary lg", iconName: "plus" }) : `<p class="muted">The install link isn't set up yet.</p>`}
      </div>
      <p class="hero-note">${locked ? "The server is already chosen. Discord will ask you to confirm." : "You'll choose the server on Discord's own screen. This page never sees your servers."}</p>
    </div>
    <div class="panel">
      <h2>${icon("shield")} What it asks for</h2>
      <ul class="permit">${PERMISSIONS.map(([name, why]) => `<li><strong>${esc(name)}</strong><span>${esc(why)}</span></li>`).join("")}</ul>
      <p class="muted small">It doesn't read your messages, and it doesn't ask to manage the server.</p>
    </div>
  </div>
  <div class="wrap install-next">
    <h2>After it's in</h2>
    <ol class="steps">
      <li><h3>Pick a channel</h3><p>Choose where announcements go, in Discord or on the dashboard.</p><code class="cmd">/channel set <b>#releases</b></code></li>
      <li><h3>Watch a repository</h3><p>Releases, commits, deployments and more. Only new activity is posted.</p><code class="cmd">/repo add <b>owner/repo</b></code></li>
      <li><h3>Leave it running</h3><p>${data.webhooks ? "Posts usually arrive within a few seconds." : "The bot checks on its own, so you don't have to."} Pause a watch any time without deleting it.</p></li>
    </ol>
  </div>
</section>`;
  return page({
    title: `Add ${data.botName} to Discord`,
    description: `Add ${data.botName} to a Discord server. It only asks for the permissions posting needs.`,
    data: pageData,
    path: "/install",
    body,
  });
}

/** Terms of Service or Privacy Policy, from the repository's Markdown file. */
function documentPage(doc, data, path) {
  const [first, ...rest] = doc.html.split("\n");
  const updated = /^<p><em>Last updated/.test(first) ? first.replace(/<\/?(p|em)>/g, "") : null;
  const html = updated ? rest.join("\n") : doc.html;
  const toc = doc.headings.length > 2
    ? `<aside class="toc"><p class="toc-title">On this page</p><ul>${doc.headings.map((heading) => `<li><a href="#${esc(heading.id)}">${esc(heading.text)}</a></li>`).join("")}</ul></aside>`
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
  return page({ title: `${doc.title} | ${data.botName}`, description: `${doc.title} for the ${data.botName} Discord bot.`, data, path, body });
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

function relative(timestamp, now) {
  const minutes = Math.round(Math.abs(timestamp - now) / 60000);
  const past = timestamp <= now;
  if (minutes < 1) return past ? "just now" : "in under a minute";
  if (minutes < 60) return past ? `${minutes} min ago` : `in ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return past ? `${hours} h ago` : `in ${hours} h`;
  const days = Math.round(hours / 24);
  return past ? `${days} d ago` : `in ${days} d`;
}

function plural(count, one, many) {
  return `${num(count)} ${Number(count) === 1 ? one : many}`;
}

/** Public status. Null readings stay unknown, so "not checked yet" is not "zero failures". */
function describeStatus(data, now = Date.now()) {
  const s = data?.status;
  if (!s) {
    return {
      state: "unknown",
      title: "Status isn't available yet",
      detail: "This page couldn't read the bot just now. Nothing you did caused it.",
      updatedLabel: "just now",
      components: [],
    };
  }
  const interval = Number(s.pollIntervalMs) > 0 ? Number(s.pollIntervalMs) : 300000;
  const checksLate = s.lastCheckAt != null && !s.checking && now - s.lastCheckAt > interval * 3;
  const halfFailing = s.watches > 0 && s.failing != null && s.failing * 2 > s.watches;
  const someFailing = s.watches > 0 && s.failing > 0;

  let state = "ok";
  let title = "All systems operational";
  let detail = "Discord is connected and GitHub checks are running.";
  if (s.online === false) {
    state = "bad";
    title = "The bot is offline";
    detail = "It isn't connected to Discord, so nothing can be posted. That's on our side.";
  } else if (checksLate) {
    state = "warn";
    title = "Checks are behind";
    detail = "Discord is up, but a GitHub check is later than it should be.";
  } else if (halfFailing) {
    state = "warn";
    title = "A lot of watches are failing";
    detail = "Discord is up. Many watches hit an error on the last check, so some posts may be missing.";
  } else if (s.lastCheckAt == null) {
    state = "ok";
    title = "Starting up";
    detail = "Discord is connected. The first GitHub check hasn't finished yet.";
  } else if (someFailing) {
    state = "warn";
    title = "Some watches need a look";
    detail = "Discord is up and checks are running. A few watches reported an error; the rest are posting.";
  }

  const discord = s.online === false
    ? { state: "bad", label: "Offline", detail: "Not connected to Discord, so announcements are paused. That's on our side. They resume when the connection comes back." }
    : s.online
      ? { state: "ok", label: "Connected", detail: `${s.ping == null ? "Connected" : `Connected, ${num(s.ping)} ms to Discord`}. Up for ${duration(s.uptimeMs)}.` }
      : { state: "unknown", label: "Unknown", detail: "No reading yet. This is not the same as being offline." };

  let checks;
  if (s.checking) {
    checks = { state: "ok", label: "Checking", detail: "A check is running now." };
  } else if (s.lastCheckAt == null) {
    checks = { state: "unknown", label: "Waiting", detail: "No check has finished yet. The first one runs shortly after the bot starts." };
  } else {
    const next = s.nextCheckAt > now ? ` Next one ${relative(s.nextCheckAt, now)}.` : checksLate ? " The next one is late." : "";
    checks = {
      state: checksLate ? "warn" : "ok",
      label: checksLate ? "Behind" : "On time",
      detail: `Last finished ${relative(s.lastCheckAt, now)}. Checks run about every ${duration(interval)}.${next}`,
    };
  }

  const webhooks = !s.webhooks
    ? { state: "off", label: "Off", detail: "Instant delivery is off. Posts still go out on the regular check. This is a setting, not an outage." }
    : s.lastWebhookAt
      ? { state: "ok", label: "On", detail: `GitHub can wake the bot immediately. The last one arrived ${relative(s.lastWebhookAt, now)}.` }
      : { state: "ok", label: "On", detail: "GitHub can wake the bot immediately. None have arrived since this process started." };

  let watches;
  if (s.watches == null) {
    watches = { state: "unknown", label: "Unknown", detail: "The watch count isn't available yet." };
  } else if (s.watches === 0) {
    watches = { state: "off", label: "None yet", detail: "No repositories are being watched yet. Add one with /repo add and it will show up here." };
  } else if (s.failing == null) {
    watches = { state: "unknown", label: plural(s.watches, "watch", "watches"), detail: `${plural(s.watches, "repository is", "repositories are")} watched. The error count isn't available.` };
  } else if (s.failing === 0) {
    watches = { state: "ok", label: "Clear", detail: `All ${plural(s.watches, "watch", "watches")} checked without an error.` };
  } else {
    watches = {
      state: "warn",
      label: plural(s.failing, "error", "errors"),
      detail: `${plural(s.failing, "watch", "watches")} of ${num(s.watches)} reported an error on the last check. The others are still posting. The cause is that watch or GitHub, not the whole bot.`,
    };
  }

  const announcements = s.announcements24h == null
    ? { state: "unknown", label: "Unknown", detail: "Today's announcement count isn't available." }
    : {
      state: "ok",
      label: num(s.announcements24h),
      detail: Number(s.announcements24h) === 0
        ? `No announcements in the last 24 hours.${s.announcements7d == null ? "" : ` ${plural(s.announcements7d, "announcement", "announcements")} in the last 7 days.`}`
        : `${plural(s.announcements24h, "announcement", "announcements")} in the last 24 hours${s.announcements7d == null ? "." : `, ${num(s.announcements7d)} in the last 7 days.`}`,
    };

  return {
    state,
    title,
    detail,
    updatedLabel: "just now",
    components: [
      { name: "Discord", ...discord },
      { name: "GitHub checks", ...checks },
      { name: "Instant delivery", ...webhooks },
      { name: "Watches", ...watches },
      { name: "Announcements", ...announcements },
    ],
  };
}

function statusReport(data, now = Date.now()) {
  const view = describeStatus(data, now);
  const status = view.state === "bad" ? "down" : view.state === "warn" ? "degraded" : view.state === "unknown" ? "unknown" : "operational";
  return {
    status,
    summary: view.title,
    updatedAt: new Date(now).toISOString(),
    components: view.components.map(({ name, state: component, label, detail }) => ({ name, status: component, label, detail })),
  };
}

function statusPage(data) {
  const view = describeStatus(data);
  const rows = view.components.map((component) => `<article class="status-row">
    <h2>${esc(component.name)}</h2>
    <span class="status-pill ${esc(component.state)}">${icon(component.state === "ok" ? "check" : component.state === "bad" || component.state === "warn" ? "alert" : "refresh")}<span>${esc(component.label)}</span></span>
    <p>${esc(component.detail)}</p>
  </article>`).join("");
  const empty = `<div class="chart-empty"><strong>No readings yet</strong><p>Status shows up here once the bot can be read. This is not the same as everything being down.</p></div>`;
  const body = `<section class="status-page"><div class="wrap narrow">
    <h1>Status</h1>
    <p class="lead">Whether ${esc(data.botName)} can reach Discord and GitHub right now.</p>
    <div class="status-banner ${esc(view.state)}" role="status">
      <span class="status-dot" aria-hidden="true"></span>
      <div><strong>${esc(view.title)}</strong><p>${esc(view.detail)}</p></div>
    </div>
    ${rows ? `<div class="status-list">${rows}</div>` : empty}
    <p class="status-meta">Updated ${esc(view.updatedLabel)}. <a href="/status.json">Status as JSON</a></p>
  </div></section>`;
  return page({
    title: `Status | ${data.botName}`,
    description: `${view.title}. Live status for the ${data.botName} Discord bot.`,
    data,
    path: "/status",
    body,
  });
}

function notFoundPage(data) {
  const body = `<section class="not-found"><div class="wrap narrow"><h1>This page doesn't exist</h1><p class="muted">It may have moved, or the link has a typo.</p><a class="btn primary" href="/">${icon("back")}<span>Back to the home page</span></a></div></section>`;
  return page({ title: `Page not found | ${data.botName}`, description: "Page not found.", data, path: null, body, noindex: true });
}

module.exports = { homePage, installPage, documentPage, messagePage, notFoundPage, statusPage, statusReport, duration, icon, avatar, footer, discordPost, foldingNotes, ASSET_VERSION };

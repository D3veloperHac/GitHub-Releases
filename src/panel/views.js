// HTML for the user dashboard at /dashboard. Everything shown is escaped with
// esc(); notices may use **bold** and `code`, which are added after escaping.
const { esc } = require("../site/markdown");
const { icon, avatar, footer, discordPost, foldingNotes, ASSET_VERSION: SITE_VERSION } = require("../site/views");
const { POSTS, REPO } = require("../site/posts");
const { WATCH_TYPES, WATCH_LABELS, WATCH_DESCRIPTIONS } = require("../commands");

const ASSET_VERSION = "6";

const KIND_NAMES = {
  releases: "Releases",
  deployments: "Deployments",
  tags: "Tags",
  commits: "Commits",
  issues: "Issues",
  pulls: "Pull requests",
  stars: "Star milestones",
};

function plural(count, word, many = `${word}s`) {
  return `${Number(count).toLocaleString("en-US")} ${count === 1 ? word : many}`;
}

function ago(timestamp, now = Date.now()) {
  if (!timestamp) return "not yet";
  const seconds = Math.max(0, Math.round((now - timestamp) / 1000));
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)} h ago`;
  return `${Math.round(seconds / 86400)} d ago`;
}

/** Escaped text with **bold** and `code`. */
function rich(text) {
  return esc(text)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`]+)`/g, "<code>$1</code>");
}

function serverIcon(server, className = "") {
  // The same name on the next page makes the browser move the icon there.
  const shared = `style="view-transition-name:server-${esc(server.id)}"`;
  if (server.iconUrl) {
    return `<img ${shared} class="server-icon ${className}" src="${esc(server.iconUrl)}" alt="" width="48" height="48">`;
  }
  const initials = String(server.name ?? "?").split(/\s+/).filter(Boolean).slice(0, 3).map((word) => [...word][0]).join("");
  return `<span ${shared} class="server-icon initials ${className}" aria-hidden="true">${esc(initials || "?")}</span>`;
}

function userAvatarUrl(user) {
  if (!user) return null;
  if (user.avatar) {
    return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=64`;
  }
  return `https://cdn.discordapp.com/embed/avatars/${Number((BigInt(user.id) >> 22n) % 6n)}.png`;
}

function csrfField(ctx) {
  return `<input type="hidden" name="csrf" value="${esc(ctx.csrf)}">`;
}

function notice(item) {
  if (!item) return "";
  return `<div class="notice ${item.ok ? "ok" : "bad"}" role="${item.ok ? "status" : "alert"}">${icon(item.ok ? "check" : "alert")}<p>${rich(item.text)}</p></div>`;
}

function layout(ctx, { title, body, bodyClass = "" }) {
  const brand = ctx.brand;
  const user = ctx.user;
  const account = user
    ? `<a class="me" href="/dashboard" title="Your servers"><img class="avatar sm round" src="${esc(userAvatarUrl(user))}" alt="" width="30" height="30"><span>${esc(user.globalName ?? user.username)}</span></a>
      <form method="post" action="/dashboard/logout">${csrfField(ctx)}<button class="btn ghost sm" type="submit">${icon("logout")}<span class="hide-xs">Sign out</span></button></form>`
    : `<a class="btn ghost sm" href="/">${icon("back")}<span>Home</span></a>`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)}</title>
<meta name="theme-color" content="#0c0e13">
${brand.avatarUrl ? `<link rel="icon" href="${esc(brand.avatarUrl)}">` : ""}
<link rel="preload" href="/assets/onest.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/assets/site.css?v=${SITE_VERSION}">
<link rel="stylesheet" href="/dashboard/assets/panel.css?v=${ASSET_VERSION}">
<script type="module" src="/dashboard/assets/panel.js?v=${ASSET_VERSION}"></script>
</head>
<body class="dash ${bodyClass}">
<header class="topbar">
  <div class="wrap topbar-inner">
    <a class="logo" href="/">${avatar(brand.avatarUrl, brand.botName, "sm")}<span>${esc(brand.botName)}</span></a>
    <a class="crumb" href="/dashboard">Dashboard</a>
    <div class="topbar-actions">${account}</div>
  </div>
</header>
<main>
${body}
</main>
${footer(brand)}
</body>
</html>`;
}

/** Signed out: what the dashboard is, and the sign-in button. */
function signInPage(ctx, { next = null, error = null } = {}) {
  const brand = ctx.brand;
  const href = `/dashboard/login${next ? `?next=${encodeURIComponent(next)}` : ""}`;
  const body = `
<section class="signin">
  <div class="signin-card">
    ${avatar(brand.avatarUrl, brand.botName, "xl")}
    <h1>Set up ${esc(brand.botName)} from your browser</h1>
    <p class="lead">Choose channels, add repositories and change every setting for the servers you manage.</p>
    ${notice(error ? { ok: false, text: error } : ctx.notice)}
    <a class="btn primary lg" href="${esc(href)}">${icon("login")}<span>Sign in with Discord</span></a>
    <ul class="signin-points">
      <li>${icon("shield")}<span>Only your username, avatar and server list are shared.</span></li>
      <li>${icon("check")}<span>Nothing is ever posted as you.</span></li>
      <li>${icon("lock")}<span>You need <strong>Manage Server</strong> to change a server, just like the slash commands.</span></li>
    </ul>
    <p class="muted small">See the <a href="/privacy">Privacy Policy</a>.</p>
  </div>
</section>`;
  return layout(ctx, { title: `Dashboard | ${brand.botName}`, body });
}

function serverCard(server) {
  if (!server.botIn) {
    return `<div class="server-card off">
      ${serverIcon(server)}
      <div class="server-text"><strong>${esc(server.name)}</strong><span>Not added yet</span></div>
      <a class="btn primary sm" href="${esc(server.inviteUrl)}" rel="noreferrer" target="_blank">${icon("plus")}<span>Add</span></a>
    </div>`;
  }
  const summary = server.watches
    ? `${plural(server.repositories, "repository", "repositories")}, ${plural(server.watches, "watch", "watches")}`
    : "Nothing watched yet";
  return `<a class="server-card" href="/dashboard/servers/${esc(server.id)}">
    ${serverIcon(server)}
    <div class="server-text"><strong>${esc(server.name)}</strong><span>${esc(summary)}${server.failing ? `, <em class="bad-text">${esc(plural(server.failing, "error"))}</em>` : ""}</span></div>
    ${icon("chevron")}
  </a>`;
}

/** Signed in: the servers someone can manage. */
function serversPage(servers, ctx) {
  const ready = servers.filter((server) => server.botIn);
  const invite = servers.filter((server) => !server.botIn);
  const empty = servers.length === 0
    ? `<div class="empty">${icon("grid")}<h2>No servers you can manage</h2><p class="muted">Discord didn't return a server where you have Manage Server. If you were just given that permission, refresh the list.</p><a class="btn" href="/dashboard?refresh=1">${icon("refresh")}<span>Refresh</span></a></div>`
    : "";
  const body = `
<section class="dash-head">
  <div class="wrap head-row">
    <div>
      <h1>Your servers</h1>
      <p class="muted">Servers where you can manage the bot. Pick one to set it up.</p>
    </div>
    <a class="btn sm" href="/dashboard?refresh=1">${icon("refresh")}<span>Refresh</span></a>
  </div>
</section>
<section class="dash-body">
  <div class="wrap">
    ${notice(ctx.notice)}
    ${empty}
    ${ready.length ? `<h2 class="group-title">With ${esc(ctx.brand.botName)} <span>${ready.length}</span></h2><div class="server-grid">${ready.map(serverCard).join("")}</div>` : ""}
    ${invite.length ? `<h2 class="group-title">Add the bot <span>${invite.length}</span></h2><p class="muted small group-hint">After adding it, come back and press Refresh.</p><div class="server-grid">${invite.map(serverCard).join("")}</div>` : ""}
  </div>
</section>`;
  return layout(ctx, { title: `Your servers | ${ctx.brand.botName}`, body });
}

function channelLabel(channel) {
  if (!channel) return null;
  if (channel.hidden) return "a channel you can't see";
  if (channel.missing) return "a deleted channel";
  return `#${channel.name}`;
}

/** A <select> of channels, grouped by category like in Discord. */
function channelOptions(channels, selected, { blankLabel = null, current = null } = {}) {
  const options = [];
  if (blankLabel !== null) {
    options.push(`<option value=""${selected ? "" : " selected"}>${esc(blankLabel)}</option>`);
  }
  // A channel that's chosen but not in the list (hidden from this person, or deleted) stays chosen.
  if (selected && !channels.some((channel) => channel.id === selected)) {
    options.push(`<option value="${esc(selected)}" selected>${esc(channelLabel(current) ?? "Current channel")}</option>`);
  }
  let group = undefined;
  for (const channel of channels) {
    if (channel.category !== group) {
      if (group !== undefined) options.push("</optgroup>");
      group = channel.category;
      options.push(`<optgroup label="${esc(group ?? "No category")}">`);
    }
    const usable = channel.youCanPost && channel.botCanPost;
    const note = !channel.youCanPost ? " (you can't post here)" : !channel.botCanPost ? " (bot can't post here)" : channel.announcement ? " (announcement)" : "";
    const isSelected = channel.id === selected;
    options.push(`<option value="${esc(channel.id)}"${isSelected ? " selected" : ""}${!usable && !isSelected ? " disabled" : ""}>#${esc(channel.name)}${esc(note)}</option>`);
  }
  if (group !== undefined) options.push("</optgroup>");
  return options.join("");
}

function roleOptions(roles, selected, current = null) {
  const options = [`<option value=""${selected ? "" : " selected"}>No ping</option>`];
  if (selected && !roles.some((role) => role.id === selected)) {
    options.push(`<option value="${esc(selected)}" selected>${esc(current?.name ? `@${current.name}` : "A deleted role")}</option>`);
  }
  for (const role of roles) {
    const isSelected = role.id === selected;
    const note = role.usable ? (role.mentionable ? "" : " (not mentionable)") : " (needs Mention All Roles)";
    options.push(`<option value="${esc(role.id)}"${isSelected ? " selected" : ""}${!role.usable && !isSelected ? " disabled" : ""}>@${esc(role.name)}${esc(note)}</option>`);
  }
  return options.join("");
}

function chip(text, { kind = "", iconName = null, title = null } = {}) {
  return `<span class="chip ${kind}"${title ? ` title="${esc(title)}"` : ""}>${iconName ? icon(iconName) : ""}${esc(text)}</span>`;
}

function pauseForm(server, watch, ctx) {
  const paused = Boolean(watch.paused);
  return `<form method="post" action="/dashboard/servers/${esc(server.id)}/watches/${esc(watch.id)}/pause">${csrfField(ctx)}<input type="hidden" name="paused" value="${paused ? "0" : "1"}"><button class="btn sm${paused ? "" : " ghost"}" type="submit">${icon(paused ? "play" : "pause")}<span>${paused ? "Resume" : "Pause"}</span></button></form>`;
}

function watchRow(server, watch, serverChannel, ctx) {
  const chips = [];
  if (watch.paused) chips.push(chip("Paused", { iconName: "pause", kind: "warn" }));
  if (watch.dmTo) {
    chips.push(chip(`DMs ${watch.dmTo}`, { iconName: "dm" }));
  } else if (watch.channel) {
    chips.push(chip(channelLabel(watch.channel), { iconName: "hash", kind: watch.channel.missing ? "warn" : "" }));
  } else {
    chips.push(chip(serverChannel ? `${channelLabel(serverChannel)} (server channel)` : "No channel set", { iconName: "hash", kind: serverChannel ? "soft" : "warn" }));
  }
  if (watch.role) chips.push(chip(watch.role.name ? `@${watch.role.name}` : "deleted role", { iconName: "ping", kind: watch.role.missing ? "warn" : "" }));
  for (const flag of watch.flags) chips.push(chip(flag, { kind: "soft" }));
  if (watch.color) chips.push(`<span class="chip soft"><i class="swatch" style="background:${esc(watch.color)}"></i>${esc(watch.color)}</span>`);
  return `<li class="watch-row k-${esc(watch.watch)}">
    <span class="kind-icon" style="view-transition-name:watch-${esc(watch.id)}">${icon(watch.watch)}</span>
    <div class="watch-info">
      <div class="watch-head">
        <div class="watch-title"><strong>${esc(KIND_NAMES[watch.watch] ?? watch.name)}</strong>${watch.target ? `<span class="muted">${esc(watch.target)}</span>` : ""}</div>
        <div class="watch-actions">
          ${pauseForm(server, watch, ctx)}
          <a class="btn sm" href="/dashboard/servers/${esc(server.id)}/watches/${esc(watch.id)}">${icon("settings")}<span>Edit</span></a>
        </div>
      </div>
      <div class="chips">${chips.join("")}</div>
      ${watch.error ? `<p class="watch-error">${icon("alert")}<span>${esc(watch.error)} Other watches on this server are still checked.</span></p>` : ""}
    </div>
  </li>`;
}

function repositoryLink(repository) {
  const [owner, name] = repository.split("/");
  return `<a class="repo-name" href="https://github.com/${esc(repository)}" rel="noreferrer" target="_blank"><span>${esc(owner)}/</span><strong>${esc(name)}</strong>${icon("external")}</a>`;
}

function addForm(server, ctx) {
  const draft = ctx.draft ?? {};
  const chosen = new Set(draft.watch ?? ["releases"]);
  const kinds = WATCH_TYPES.map((watch) => `<label class="kind-pick k-${watch}">
      <input type="checkbox" name="watch" value="${watch}"${chosen.has(watch) ? " checked" : ""}>
      <span class="kind-icon">${icon(watch)}</span>
      <span class="kind-text"><strong>${esc(KIND_NAMES[watch])}</strong><small>${esc(WATCH_DESCRIPTIONS[watch] ?? WATCH_LABELS[watch])}</small></span>
      <span class="tick">${icon("check")}</span>
    </label>`).join("");
  const serverChannel = server.channel ? `Server channel (${channelLabel(server.channel)})` : "Server channel (not set yet)";
  const open = ctx.draft || !server.repositories.length;
  return `<details class="panel add" id="add"${open ? " open" : ""}>
    <summary><span class="add-icon">${icon("plus")}</span><span><strong>Add a repository</strong><small>Choose what to announce and where</small></span></summary>
    <form class="add-form" method="post" action="/dashboard/servers/${esc(server.id)}/watches">
    ${csrfField(ctx)}
    ${ctx.draft ? notice(ctx.notice) : ""}
    <label class="field">
      <span class="label">Repository</span>
      <input name="repository" value="${esc(draft.repository ?? "")}" placeholder="owner/name, e.g. nodejs/node" required maxlength="140" autocomplete="off" autocapitalize="off" spellcheck="false">
    </label>
    <fieldset class="field">
      <legend class="label">What to announce <span class="muted">(pick one or more)</span></legend>
      <div class="kind-picks">${kinds}</div>
    </fieldset>
    <div class="field-row">
      <label class="field">
        <span class="label">Channel</span>
        <select name="channel">${channelOptions(server.channels, draft.channel ?? "", { blankLabel: serverChannel })}</select>
      </label>
      <label class="field">
        <span class="label">Ping role</span>
        <select name="ping_role">${roleOptions(server.roles, draft.ping_role ?? "")}</select>
      </label>
    </div>
    <div class="field-row when-row">
      <label class="field when-commits">
        <span class="label">Branch <span class="muted">(commits)</span></span>
        <input name="branch" value="${esc(draft.branch ?? "")}" placeholder="The default branch" maxlength="100" autocomplete="off" spellcheck="false">
      </label>
      <label class="field when-deployments">
        <span class="label">Environment <span class="muted">(deployments)</span></span>
        <input name="environment" value="${esc(draft.environment ?? "")}" placeholder="All environments, or e.g. production" maxlength="100" autocomplete="off" spellcheck="false">
      </label>
    </div>
    <label class="check when-releases"><input type="checkbox" name="prereleases"${draft.prereleases === false ? "" : " checked"}><span class="switch" aria-hidden="true"></span><span>Announce pre-releases, such as betas</span></label>
    <div class="form-foot">
      <p class="muted small">Only new activity is announced, not what's already there.</p>
      <button class="btn primary" type="submit">${icon("plus")}<span>Add repository</span></button>
    </div>
  </form></details>`;
}

const UPDATE_LABELS = [
  ["default", "Let the bot decide", "The owner's DMs or the announcement channel"],
  ["dm", "Server owner's DMs", null],
  ["channel", "Announcement channel", null],
  ["off", "Off", "Don't send bot updates"],
];

/** One server: its watches, the add form and server-wide settings. */
function serverPage(server, ctx) {
  const watches = server.repositories.length
    ? server.repositories.map((group) => `<div class="repo">
        <div class="repo-head">${repositoryLink(group.repository)}<span class="muted small">${esc(plural(group.watches.length, "watch", "watches"))}</span></div>
        <ul class="watch-rows">${group.watches.map((watch) => watchRow(server, watch, server.channel, ctx)).join("")}</ul>
      </div>`).join("")
    : `<div class="empty small-empty">${icon("releases")}<h3>Nothing watched yet</h3><p class="muted">This server has the bot, and no repositories. Add one above. Only new activity is posted.</p></div>`;
  const pills = [
    `<span class="pill">${esc(plural(server.counts.repositories, "repository", "repositories"))}</span>`,
    `<span class="pill">${esc(plural(server.counts.watches, "watch", "watches"))}</span>`,
    server.counts.failing ? `<span class="pill bad"><span class="dot"></span>${esc(plural(server.counts.failing, "error"))}</span>` : "",
    server.github.connected ? `<span class="pill ok-soft">${icon("link")}GitHub: ${esc(server.github.account ?? "connected")}</span>` : "",
  ].join("");
  const github = server.github;
  const githubPanel = `<div class="panel side-panel">
    <h3>GitHub connection</h3>
    ${github.connected
      ? `<p class="muted small">Connected to <strong>${esc(github.account ?? "an account")}</strong>${github.connectedBy ? ` by ${esc(github.connectedBy)}` : ""} ${esc(ago(github.connectedAt))}. Private repositories it was given can be watched here.</p>
        <div class="side-actions">
          ${github.available ? `<a class="btn sm" href="/dashboard/servers/${esc(server.id)}/github/connect" target="_blank" rel="noreferrer">${icon("refresh")}<span>Change</span></a>` : ""}
          <details class="confirm">
            <summary class="btn sm danger-ghost">${icon("trash")}<span>Disconnect</span></summary>
            <form method="post" action="/dashboard/servers/${esc(server.id)}/github/disconnect">${csrfField(ctx)}
              <p class="small">Watches of private repositories will stop working.</p>
              <button class="btn sm danger" type="submit">Disconnect GitHub</button>
            </form>
          </details>
        </div>`
      : `<p class="muted small">This server uses the bot's shared access, so only public repositories can be watched.${github.available ? " Connect your own GitHub to watch private ones." : ""}</p>
        ${github.available ? `<div class="side-actions"><a class="btn sm" href="/dashboard/servers/${esc(server.id)}/github/connect" target="_blank" rel="noreferrer">${icon("link")}<span>Connect GitHub</span></a></div><p class="muted tiny">Opens GitHub. You choose which repositories the read-only app can see.</p>` : ""}`}
  </div>`;
  const body = `
<section class="dash-head">
  <div class="wrap">
    <a class="back" href="/dashboard">${icon("back")}Your servers</a>
    <div class="server-title">
      ${serverIcon(server, "lg")}
      <div><h1>${esc(server.name)}</h1><div class="pills">${pills}</div></div>
    </div>
  </div>
</section>
<section class="dash-body">
  <div class="wrap dash-grid">
    <div class="dash-main">
      ${ctx.draft ? "" : notice(ctx.notice)}
      ${server.botMissing ? notice({ ok: false, text: "The bot's own member couldn't be loaded, so channel checks may be off. Try again in a moment." }) : ""}
      ${addForm(server, ctx)}
      <div class="panel" id="watches">
        <div class="panel-head"><h2>Watched repositories</h2></div>
        ${watches}
      </div>
    </div>
    <aside class="dash-side">
      <form class="panel side-panel" data-track method="post" action="/dashboard/servers/${esc(server.id)}/channel">
        ${csrfField(ctx)}
        <h3>Announcement channel</h3>
        <p class="muted small">Where announcements are posted, unless a watch has its own channel.</p>
        ${server.channel ? "" : `<p class="warn-text small">${icon("alert")}<span>Not set yet, so nothing can be posted.</span></p>`}
        <select name="channel" aria-label="Announcement channel" required>${channelOptions(server.channels, server.channel?.id ?? "", { blankLabel: server.channel ? null : "Choose a channel", current: server.channel })}</select>
        <div class="side-actions"><button class="btn sm primary" type="submit">Save</button></div>
      </form>
      <form class="panel side-panel" data-track method="post" action="/dashboard/servers/${esc(server.id)}/updates">
        ${csrfField(ctx)}
        <h3>Bot updates</h3>
        <p class="muted small">Rare news about the bot itself, such as new features. Repository announcements aren't affected.</p>
        <div class="radios">${UPDATE_LABELS.map(([value, label, hint]) => `<label class="radio"><input type="radio" name="send_to" value="${value}"${server.updates === value ? " checked" : ""}><span><strong>${esc(label)}</strong>${hint ? `<small>${esc(hint)}</small>` : ""}</span></label>`).join("")}</div>
        <div class="side-actions"><button class="btn sm" type="submit">Save</button></div>
      </form>
      ${githubPanel}
      <div class="panel side-panel tip">
        <h3>Prefer Discord?</h3>
        <p class="muted small">Everything here also works with <code>/repo</code>, <code>/channel</code> and <code>/github</code>. Changes show up in both places.</p>
      </div>
    </aside>
  </div>
</section>`;
  return layout(ctx, { title: `${server.name} | Dashboard`, body });
}

function toggle(name, label, hint, checked) {
  return `<label class="toggle"><input type="checkbox" name="${name}"${checked ? " checked" : ""}><span class="switch" aria-hidden="true"></span><span class="toggle-text"><strong>${esc(label)}</strong>${hint ? `<small>${hint}</small>` : ""}</span></label>`;
}

function select(name, label, options, selected, hint = null) {
  return `<label class="field"><span class="label">${esc(label)}</span><select name="${name}">${options.map(([value, text]) => `<option value="${value}"${value === selected ? " selected" : ""}>${esc(text)}</option>`).join("")}</select>${hint ? `<small class="hint">${hint}</small>` : ""}</label>`;
}

/** An example post with this watch's settings. panel.js keeps it up to date while they're changed. */
function watchPreview(data, brand) {
  const { subscription: sub, described, applies } = data;
  const kind = described.watch;
  const [, name] = sub.repository.split("/");
  const example = { repo: sub.repository, version: "v2.4.0", name: `${name} 2.4` };
  const usual = POSTS[kind].title.replace(REPO, () => sub.repository);
  const title = applies.title && sub.title
    ? sub.title.replace(/\{(repo|version|name)\}/g, (_, key) => example[key])
    : usual;
  const fold = (on, open, html) => `<div class="fold${open ? " open" : ""}" data-on="${on}"><div>${html}</div></div>`;
  const shown = applies.notes ? sub.notes || "full" : "full";
  const notes = kind === "releases" ? foldingNotes(shown) : POSTS[kind].notes ? `<div class="dc-notes">${POSTS[kind].notes}</div>` : "";
  const channel = sub.dm ? "Direct message" : channelLabel(described.channel ?? data.serverChannel) ?? "No channel yet";
  const post = discordPost(brand, kind, {
    ping: fold("ping", sub.ping_role_id && !sub.dm, `<div class="discord-text"><span class="mention">${esc(described.role?.name ? `@${described.role.name}` : "@role")}</span></div>`),
    title: `<span data-title data-usual="${esc(usual)}" data-example="${esc(JSON.stringify(example))}">${esc(title)}</span>`,
    notes: notes && fold("notes", shown !== "hidden", notes),
    extra: fold("thread", sub.threads && !sub.dm, '<div class="dc-thread"><strong>Thread</strong><span>4 messages</span></div>'),
  }).replace(`<div class="dc-sub">${REPO}</div>`, () => `<div class="dc-sub">${esc(sub.repository)}</div>`);
  return `<figure class="preview" aria-label="Example announcement"${described.color && kind !== "stars" ? ` style="--color:${esc(described.color)}"` : ""} data-kind="${esc(kind)}">
        <div class="discord-bar"><span data-channel>${esc(channel)}</span></div>
        ${post}
        <figcaption>${sub.digest ? `Sent as one ${esc(sub.digest)} summary.` : "Example post with your settings."}</figcaption>
      </figure>`;
}

/** One watch's settings, like /repo settings. */
function watchPage(data, ctx, now = Date.now()) {
  const { server, subscription: sub, described, applies } = data;
  const serverChannel = data.serverChannel ? `Server channel (${channelLabel(data.serverChannel)})` : "Server channel (not set yet)";
  const what = [];
  if (applies.branch) what.push(`<label class="field"><span class="label">Branch</span><input name="branch" value="${esc(sub.branch ?? "")}" placeholder="The default branch" maxlength="100" autocomplete="off" spellcheck="false"></label>`);
  if (applies.environment) what.push(`<label class="field"><span class="label">Environment</span><input name="environment" value="${esc(sub.environment ?? "")}" placeholder="All environments" maxlength="100" autocomplete="off" spellcheck="false"><small class="hint">Only announce deployments to this environment, such as <code>production</code> or <code>github-pages</code>.</small></label>`);
  if (applies.filter) {
    const hint = ["releases", "tags"].includes(sub.watch)
      ? "Only tags that match, such as <code>v*</code>. Separate several with commas."
      : "Only items with one of these labels, comma-separated.";
    what.push(`<label class="field"><span class="label">Filter</span><input name="filter" value="${esc(sub.filter ?? "")}" placeholder="Announce everything" maxlength="200" autocomplete="off" spellcheck="false"><small class="hint">${hint}</small></label>`);
  }
  const whatToggles = [];
  if (applies.prereleases) whatToggles.push(toggle("prereleases", "Pre-releases", "Also announce betas and release candidates.", sub.include_prereleases !== false));
  if (applies.files_only) whatToggles.push(toggle("files_only", "Only with files", "Skip releases that have nothing to download.", sub.files_only));
  if (applies.skip_bots) whatToggles.push(toggle("skip_bots", "Skip bots", "Skip bots, <code>[skip ci]</code> and <code>chore:</code> items.", sub.skip_bots));
  const look = [];
  if (applies.digest) look.push(select("digest", "Digest", [["", "Off: post each one"], ["daily", "Daily summary"], ["weekly", "Weekly summary"]], sub.digest ?? "", "One summary post a day or week instead of a post for each item."));
  if (applies.notes) look.push(select("notes", sub.watch === "releases" ? "Release notes" : "Description", [["full", "Full"], ["short", "Short (first lines)"], ["hidden", "Hidden"]], sub.notes && sub.notes !== "full" ? sub.notes : "full"));
  look.push(`<label class="field"><span class="label">Accent colour</span><span class="color-input">${described.color ? `<i class="swatch" style="background:${esc(described.color)}"></i>` : '<i class="swatch empty"></i>'}<input name="color" value="${esc(described.color ?? "")}" placeholder="Default" maxlength="7" autocomplete="off" spellcheck="false" pattern="#?[0-9A-Fa-f]{6}"></span><small class="hint">A hex colour such as <code>#5865F2</code>. Empty for the default.</small></label>`);
  if (applies.title) look.push(`<label class="field wide"><span class="label">Title</span><input name="title" value="${esc(sub.title ?? "")}" placeholder="The release's own title" maxlength="150" autocomplete="off"><small class="hint">Use <code>{repo}</code>, <code>{version}</code> and <code>{name}</code>, for example <code>{name} is out!</code></small></label>`);

  const siblings = data.siblings.length > 1
    ? `<nav class="tabs" aria-label="Watches of this repository">${data.siblings.map((item) => `<a class="tab k-${esc(item.watch)}${item.id === sub.id ? " active" : ""}" href="/dashboard/servers/${esc(server.id)}/watches/${esc(item.id)}">${icon(item.watch)}${esc(KIND_NAMES[item.watch] ?? item.name)}</a>`).join("")}</nav>`
    : "";
  const status = described.paused
    ? `<p class="muted small">Paused. Nothing is posted until you resume it. What happens while it's paused is posted on the next check.</p>`
    : described.error
      ? `<p class="watch-error">${icon("alert")}<span>${esc(described.error)}</span></p>`
      : `<p class="muted small">Last checked ${esc(ago(described.lastCheckedAt, now))}.</p>`;

  const body = `
<section class="dash-head">
  <div class="wrap">
    <a class="back" href="/dashboard/servers/${esc(server.id)}">${icon("back")}${esc(server.name)}</a>
    <div class="server-title k-${esc(sub.watch)}">
      <span class="kind-icon lg" style="view-transition-name:watch-${esc(sub.id)}">${icon(sub.watch)}</span>
      <div><h1>${esc(KIND_NAMES[sub.watch] ?? described.name)}</h1><p class="muted">for ${repositoryLink(sub.repository)}</p></div>
    </div>
    ${siblings}
  </div>
</section>
<section class="dash-body">
  <div class="wrap dash-grid watch-grid">
    <div class="dash-main">
      ${notice(ctx.notice)}
      <form class="panel settings-form" data-track method="post" action="/dashboard/servers/${esc(server.id)}/watches/${esc(sub.id)}">
        ${csrfField(ctx)}
        <div class="form-section">
          <h2>Where it's posted</h2>
          <div class="field-row">
            <label class="field"><span class="label">Channel</span><select name="channel">${channelOptions(data.channels, sub.channel_id ?? "", { blankLabel: serverChannel, current: described.channel })}</select></label>
            <label class="field"><span class="label">Ping role</span><select name="ping_role">${roleOptions(data.roles, sub.ping_role_id ?? "", described.role)}</select></label>
          </div>
          <div class="toggles">
            ${toggle("dm", "Send by DM instead", described.dmTo && described.dmTo !== "you" ? `Currently sent to ${esc(described.dmTo)}, who turned it on.` : "Sent to whoever turns this on, instead of a channel.", sub.dm)}
            ${toggle("threads", "Open a thread", "Start a discussion thread under each announcement.", sub.threads)}
          </div>
        </div>
        ${what.length || whatToggles.length ? `<div class="form-section">
          <h2>What's announced</h2>
          ${what.length ? `<div class="field-row${what.length === 1 ? " single" : ""}">${what.join("")}</div>` : ""}
          ${whatToggles.length ? `<div class="toggles">${whatToggles.join("")}</div>` : ""}
        </div>` : ""}
        <div class="form-section">
          <h2>How it looks</h2>
          <div class="field-row">${look.join("")}</div>
        </div>
        <div class="form-foot">
          <a class="btn ghost" href="/dashboard/servers/${esc(server.id)}">Cancel</a>
          <button class="btn primary" type="submit">${icon("check")}<span>Save changes</span></button>
        </div>
        <div class="save-bar" hidden><span role="status">Unsaved changes</span><button class="btn ghost sm" type="reset">Reset</button><button class="btn primary sm" type="submit">${icon("check")}<span>Save changes</span></button></div>
      </form>
    </div>
    <aside class="dash-side">
      ${watchPreview(data, ctx.brand)}
      <div class="panel side-panel">
        <h3>Status</h3>
        ${status}
        ${pauseForm(server, described, ctx)}
      </div>
      <div class="panel side-panel danger-zone">
        <h3>Remove</h3>
        <p class="muted small">Stop announcing ${esc(described.name)} for ${esc(sub.repository)}. Other watches of this repository stay.</p>
        <details class="confirm">
          <summary class="btn sm danger-ghost">${icon("trash")}<span>Remove watch</span></summary>
          <form method="post" action="/dashboard/servers/${esc(server.id)}/watches/${esc(sub.id)}/remove">${csrfField(ctx)}
            <p class="small">Are you sure? This can't be undone.</p>
            <button class="btn sm danger" type="submit">Yes, remove it</button>
          </form>
        </details>
      </div>
    </aside>
  </div>
</section>`;
  return layout(ctx, { title: `${KIND_NAMES[sub.watch] ?? described.name} for ${sub.repository} | Dashboard`, body });
}

/** A problem page: no access, not found, Discord unreachable. */
function errorPage(ctx, { title, message, status = 400 }) {
  const body = `<section class="signin"><div class="signin-card compact">
    <span class="message-icon bad">${icon(status === 404 ? "grid" : "lock")}</span>
    <h1>${esc(title)}</h1>
    <p class="muted">${rich(message)}</p>
    <a class="btn primary" href="/dashboard">${icon("back")}<span>Your servers</span></a>
  </div></section>`;
  return layout(ctx, { title: `${title} | Dashboard`, body });
}

module.exports = { signInPage, serversPage, serverPage, watchPage, errorPage, rich, userAvatarUrl, ASSET_VERSION };

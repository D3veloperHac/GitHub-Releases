const http = require("node:http");
const crypto = require("node:crypto");

const VOTE_PATH = "/votes/discordbotlist";
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILED_LOGINS = 10;
const BASE_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};
const MAX_BODY_BYTES = 10_000;
const MAX_FORM_BYTES = 40_000;

function sameSecret(given, expected) {
  const a = crypto.createHash("sha256").update(String(given ?? "")).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function ago(timestamp, now = Date.now()) {
  if (!timestamp) return "never";
  const seconds = Math.max(0, Math.round((now - timestamp) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)} h ago`;
  return `${Math.round(seconds / 86400)} d ago`;
}

function duration(ms) {
  const minutes = Math.floor(ms / 60000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  return days > 0 ? `${days}d ${hours}h` : hours > 0 ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}

/** The dashboard page. `data` comes from getDashboardData in index.js. */
function renderDashboard(data, now = Date.now()) {
  const watches = data.watches ?? [];
  const failing = watches.filter((watch) => watch.error).length;
  const stat = (label, value) => `<div class="stat"><div class="value">${escapeHtml(value)}</div><div class="label">${escapeHtml(label)}</div></div>`;
  const rows = watches.map((watch) => `
      <tr>
        <td><a href="https://github.com/${escapeHtml(watch.repository)}" rel="noreferrer">${escapeHtml(watch.repository)}</a></td>
        <td>${escapeHtml(watch.watch)}</td>
        <td>${escapeHtml(watch.server)}</td>
        <td class="${watch.error ? "bad" : "ok"}" title="${escapeHtml(watch.error ?? "")}">${watch.error ? escapeHtml(watch.error.length > 120 ? `${watch.error.slice(0, 119)}…` : watch.error) : "OK"}</td>
        <td>${escapeHtml(ago(watch.checkedAt, now))}</td>
      </tr>`).join("");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="60">
<title>${escapeHtml(data.botName)} dashboard</title>
<style>
  :root { color-scheme: dark; --bg: #111318; --card: #1a1d24; --line: #2a2e38; --text: #e6e8ee; --muted: #8b91a0; --ok: #3fb950; --bad: #f85149; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 14px/1.5 system-ui, -apple-system, Segoe UI, sans-serif; background: var(--bg); color: var(--text); }
  main { max-width: 960px; margin: 0 auto; padding: 32px 20px; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  .sub { color: var(--muted); margin: 0 0 24px; }
  .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 12px; margin-bottom: 24px; }
  .stat { background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 14px 16px; }
  .value { font-size: 22px; font-weight: 600; font-variant-numeric: tabular-nums; }
  .label { color: var(--muted); font-size: 12px; }
  .card { background: var(--card); border: 1px solid var(--line); border-radius: 10px; overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: left; padding: 10px 14px; border-bottom: 1px solid var(--line); white-space: nowrap; }
  th { color: var(--muted); font-weight: 500; font-size: 12px; }
  tr:last-child td { border-bottom: 0; }
  a { color: var(--text); }
  .ok { color: var(--ok); } .bad { color: var(--bad); white-space: normal; min-width: 220px; }
  .empty { color: var(--muted); padding: 20px 14px; }
</style>
</head>
<body>
<main>
  <h1>${escapeHtml(data.botName)}</h1>
  <p class="sub">Up for ${escapeHtml(duration(data.uptimeMs))} · last check ${escapeHtml(ago(data.lastCheckAt, now))} · updates every minute${data.canBroadcast ? ' · <a href="/admin/broadcast">Send an update</a>' : ""}</p>
  <div class="stats">
    ${stat("Servers", data.servers)}
    ${stat("Repositories", new Set(watches.map((watch) => watch.repository)).size)}
    ${stat("Watches", watches.length)}
    ${stat("With errors", failing)}
  </div>
  <div class="card">
    ${watches.length === 0 ? '<div class="empty">Nothing is being watched yet.</div>' : `<table>
      <thead><tr><th>Repository</th><th>Watch</th><th>Server</th><th>Status</th><th>Checked</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`}
  </div>
</main>
</body>
</html>`;
}

/** The public page: what the bot does, a few numbers, and links. Nothing private. */
function renderPublicPage(data, now = Date.now()) {
  const button = (label, url, primary = false) => url
    ? `<a class="button${primary ? " primary" : ""}" href="${escapeHtml(url)}" rel="noreferrer">${escapeHtml(label)}</a>`
    : "";
  const stat = (label, value) => `<div class="stat"><div class="value">${escapeHtml(value)}</div><div class="label">${escapeHtml(label)}</div></div>`;
  const online = data.lastCheckAt && now - data.lastCheckAt < 3 * (data.pollIntervalMs ?? 300_000);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(data.botName)}</title>
<meta name="description" content="${escapeHtml(data.summary)}">
<meta property="og:title" content="${escapeHtml(data.botName)}">
<meta property="og:description" content="${escapeHtml(data.summary)}">
${data.avatarUrl ? `<meta property="og:image" content="${escapeHtml(data.avatarUrl)}">\n<link rel="icon" href="${escapeHtml(data.avatarUrl)}">` : ""}
<style>
  :root { color-scheme: dark; --bg: #0f1115; --card: #181b22; --line: #262a33; --text: #e8eaf0; --muted: #8b91a0; --accent: #5865f2; --ok: #3fb950; --warn: #d29922; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 15px/1.6 system-ui, -apple-system, Segoe UI, sans-serif; background: var(--bg); color: var(--text); }
  main { max-width: 720px; margin: 0 auto; padding: 56px 20px 40px; }
  header { text-align: center; margin-bottom: 32px; }
  .avatar { width: 88px; height: 88px; border-radius: 50%; display: block; margin: 0 auto 16px; background: var(--card); }
  h1 { font-size: 28px; margin: 0 0 8px; letter-spacing: -0.01em; }
  .summary { color: var(--muted); margin: 0 auto 16px; max-width: 520px; }
  .status { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; color: var(--muted); }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: ${online ? "var(--ok)" : "var(--warn)"}; }
  .buttons { display: flex; flex-wrap: wrap; gap: 10px; justify-content: center; margin: 24px 0 36px; }
  .button { padding: 10px 18px; border-radius: 8px; background: var(--card); border: 1px solid var(--line); color: var(--text); text-decoration: none; font-weight: 500; }
  .button:hover { border-color: var(--muted); }
  .button.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
  .stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-bottom: 36px; }
  .stat { background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 16px; text-align: center; }
  .value { font-size: 24px; font-weight: 600; font-variant-numeric: tabular-nums; }
  .label { color: var(--muted); font-size: 12px; }
  h2 { font-size: 15px; margin: 0 0 12px; }
  ul { list-style: none; padding: 0; margin: 0; background: var(--card); border: 1px solid var(--line); border-radius: 10px; }
  li { padding: 10px 16px; border-bottom: 1px solid var(--line); }
  li:last-child { border-bottom: 0; }
  code { font: 13px ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--text); }
  li span { color: var(--muted); }
  footer { text-align: center; color: var(--muted); font-size: 12px; margin-top: 32px; }
  @media (max-width: 480px) { .stats { gap: 8px; } .stat { padding: 12px 6px; } .value { font-size: 20px; } }
</style>
</head>
<body>
<main>
  <header>
    ${data.avatarUrl ? `<img class="avatar" src="${escapeHtml(data.avatarUrl)}" alt="">` : ""}
    <h1>${escapeHtml(data.botName)}</h1>
    <p class="summary">${escapeHtml(data.summary)}</p>
    <div class="status"><span class="dot"></span>${online ? "Online" : "Starting up"} · last check ${escapeHtml(ago(data.lastCheckAt, now))}</div>
  </header>
  <div class="buttons">
    ${button("Add to your server", data.inviteUrl, true)}
    ${button("Support server", data.supportUrl)}
    ${button("Vote", data.voteUrl)}
    ${button("GitHub", data.sourceUrl)}
  </div>
  <div class="stats">
    ${stat("Servers", data.servers)}
    ${stat("Repositories watched", data.repositories)}
    ${stat("Uptime", duration(data.uptimeMs))}
  </div>
  <h2>Commands</h2>
  <ul>
    ${(data.commands ?? []).map(([name, description]) => `<li><code>/${escapeHtml(name)}</code> <span>${escapeHtml(description)}</span></li>`).join("\n    ")}
  </ul>
  <footer>${data.termsUrl ? `<a href="${escapeHtml(data.termsUrl)}" style="color:inherit">Terms</a> · ` : ""}${data.privacyUrl ? `<a href="${escapeHtml(data.privacyUrl)}" style="color:inherit">Privacy</a> · ` : ""}Free and open source</footer>
</main>
</body>
</html>`;
}

/**
 * The bot's small web server, on one port (hosts like Bot-Hosting.net give one):
 *  - GET /  the public page
 *  - GET /admin  the private dashboard, behind a password (any username)
 *  - POST /votes/discordbotlist  discordbotlist.com vote webhooks
 */
function renderMessagePage(title, message) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title>
<style>body{font-family:system-ui,sans-serif;background:#313338;color:#dbdee1;display:grid;place-items:center;min-height:100vh;margin:0}main{max-width:460px;padding:32px;background:#2b2d31;border-radius:12px}h1{font-size:20px;color:#fff;margin:0 0 12px}p{line-height:1.5;margin:0}</style>
</head><body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p></main></body></html>`;
}

function sameHost(origin, host) {
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/** Reads a request body up to `limit` bytes. */
function readBody(request, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(Object.assign(new Error("The message is too long."), { status: 413 }));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(chunks)));
    request.on("error", reject);
  });
}

/** The dashboard's "Send an update" page. */
function renderBroadcastPage({ servers = 0, preview = {}, status = null, owners = 0, csrfToken, values = {}, notice = null }, now = Date.now()) {
  const v = (name, fallback = "") => escapeHtml(values[name] ?? fallback);
  const selected = (name, value, fallback) => ((values[name] || fallback) === value ? " selected" : "");
  let statusHtml = '<p class="muted">Nothing has been sent since the bot started.</p>';
  if (status) {
    const progress = status.sent + status.failed + status.skipped;
    statusHtml = `<p>${status.running ? `<b>Sending…</b> ${progress} of ${status.total} servers done. <a href="/admin/broadcast">Refresh</a>` : `<b>Last update</b> (${escapeHtml(ago(status.finishedAt, now))}): ${status.sent} delivered, ${status.failed} failed, ${status.skipped} skipped.`}</p>`
      + (status.errors?.length ? `<details><summary>Failures</summary><ul>${status.errors.map((error) => `<li>${escapeHtml(error)}</li>`).join("")}</ul></details>` : "");
  }
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Send an update</title>
<style>
  :root { color-scheme: dark; --bg: #111318; --card: #1a1d24; --line: #2a2e38; --text: #e6e8ee; --muted: #8b91a0; --ok: #3fb950; --bad: #f85149; --accent: #5865f2; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 14px/1.5 system-ui, -apple-system, Segoe UI, sans-serif; background: var(--bg); color: var(--text); }
  main { max-width: 720px; margin: 0 auto; padding: 32px 20px; }
  h1 { font-size: 20px; margin: 0 0 4px; } a { color: var(--text); }
  .muted { color: var(--muted); }
  .card { background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 18px; margin: 16px 0; }
  label { display: block; font-size: 12px; color: var(--muted); margin: 12px 0 4px; }
  input[type=text], textarea, select { width: 100%; padding: 9px 10px; border-radius: 8px; border: 1px solid var(--line); background: var(--bg); color: var(--text); font: inherit; }
  textarea { min-height: 180px; resize: vertical; }
  .row { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  .check { display: flex; gap: 8px; align-items: center; color: var(--text); font-size: 14px; margin-top: 16px; }
  .buttons { display: flex; gap: 10px; margin-top: 16px; flex-wrap: wrap; }
  button { padding: 9px 16px; border-radius: 8px; border: 1px solid var(--line); background: var(--card); color: var(--text); font: inherit; font-weight: 500; cursor: pointer; }
  button.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
  .notice { padding: 10px 14px; border-radius: 8px; margin: 16px 0; border: 1px solid; }
  .notice.ok { border-color: var(--ok); color: var(--ok); } .notice.bad { border-color: var(--bad); color: var(--bad); }
</style>
</head>
<body>
<main>
  <p><a href="/admin">← Dashboard</a></p>
  <h1>Send an update</h1>
  <p class="muted">Goes to all ${escapeHtml(servers)} servers: ${escapeHtml(preview.dm?.ownerDms ?? 0)} owners by DM, or ${escapeHtml(preview.channel?.channels ?? 0)} announcement channels (owners' DMs where a server has none). Servers can change this or opt out with /channel updates${preview.dm?.off ? ` (${escapeHtml(preview.dm.off)} have opted out)` : ""}.</p>
  ${notice ? `<div class="notice ${notice.ok ? "ok" : "bad"}">${escapeHtml(notice.text)}</div>` : ""}
  <form class="card" method="post" action="/admin/broadcast">
    <input type="hidden" name="csrf" value="${escapeHtml(csrfToken)}">
    <div class="row">
      <div><label for="send_to">Send to</label><select id="send_to" name="send_to">
        <option value="dm"${selected("send_to", "dm", "dm")}>Server owners' DMs</option>
        <option value="channel"${selected("send_to", "channel", "dm")}>Announcement channels</option>
      </select></div>
      <div><label for="style">Style</label><select id="style" name="style">
        <option value="text"${selected("style", "text", "text")}>Normal message</option>
        <option value="embed"${selected("style", "embed", "text")}>Embed</option>
      </select></div>
    </div>
    <label for="title">Title / heading (optional)</label>
    <input type="text" id="title" name="title" maxlength="200" value="${v("title")}">
    <label for="message">Message (Markdown works; mentions never ping anyone)</label>
    <textarea id="message" name="message" maxlength="4000" required>${v("message")}</textarea>
    <div class="row">
      <div><label for="color">Embed colour (optional)</label><input type="text" id="color" name="color" maxlength="7" placeholder="#5865F2" value="${v("color")}"></div>
      <div><label for="image">Image link (optional)</label><input type="text" id="image" name="image" maxlength="1000" placeholder="https://…" value="${v("image")}"></div>
    </div>
    <label class="check"><input type="checkbox" name="confirm" value="yes"> I'm sure: send it to every server</label>
    <div class="buttons">
      <button type="submit" name="action" value="test">Send test to ${owners === 1 ? "me" : `the ${escapeHtml(owners)} owners`}</button>
      <button type="submit" name="action" value="send" class="primary">Send to all servers</button>
    </div>
  </form>
  <div class="card">${statusHtml}</div>
</main>
</body>
</html>`;
}

function startWebServer({ port, voteSecret = null, onVote = () => {}, dashboardPassword = null, getDashboardData = null, getPublicData = null, broadcast = null, githubSetupPath = null, onGitHubSetup = null, log = console }) {
  // Wrong dashboard passwords per address, to slow down guessing.
  const failedLogins = new Map();
  // Proves a dashboard form came from the dashboard (see the POST check).
  const csrfToken = crypto.randomBytes(24).toString("hex");
  const server = http.createServer((request, response) => {
    log.trace?.(`Web ${request.method} ${request.url?.split("?")[0]} from ${request.socket.remoteAddress ?? "unknown"}`);
    for (const [name, value] of Object.entries(BASE_HEADERS)) {
      response.setHeader(name, value);
    }
    const finish = (status, text = "", headers = {}) => {
      response.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", ...headers });
      response.end(text);
    };
    const path = request.url?.split("?")[0];

    if (githubSetupPath && onGitHubSetup && path === githubSetupPath) {
      if (request.method !== "GET") return finish(405, "Use GET");
      const query = new URL(request.url, "http://localhost").searchParams;
      Promise.resolve(onGitHubSetup(query))
        .catch((error) => {
          log.warn?.(`GitHub connection failed: ${error.message}`);
          return { ok: false, message: error.message };
        })
        .then(({ ok, message }) => {
          response.writeHead(ok ? 200 : 400, {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            "Referrer-Policy": "no-referrer",
            "X-Frame-Options": "DENY",
            "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
          });
          response.end(renderMessagePage(ok ? "GitHub connected" : "Couldn't connect GitHub", message));
        });
      return;
    }
    if (path === VOTE_PATH && voteSecret) {
      return handleVote(request, response, finish, { voteSecret, onVote, log });
    }
    if (path === "/" && getPublicData) {
      if (request.method !== "GET" && request.method !== "HEAD") return finish(405, "Use GET");
      Promise.resolve(getPublicData())
        .then((data) => {
          response.writeHead(200, {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "public, max-age=60",
            "X-Frame-Options": "DENY",
            "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src https://cdn.discordapp.com",
          });
          response.end(request.method === "HEAD" ? undefined : renderPublicPage(data));
        })
        .catch((error) => {
          log.error(`Couldn't build the public page: ${error.message}`);
          finish(500, "Couldn't build the page.");
        });
      return;
    }
    // True when the request has the dashboard password; otherwise answers it.
    const authorized = () => {
      const [scheme, encoded] = String(request.headers.authorization ?? "").split(" ");
      const password = scheme === "Basic" && encoded ? Buffer.from(encoded, "base64").toString("utf8").split(":").slice(1).join(":") : "";
      const address = request.socket.remoteAddress ?? "unknown";
      const now = Date.now();
      const failures = (failedLogins.get(address) ?? []).filter((time) => now - time < LOGIN_WINDOW_MS);
      if (failures.length >= MAX_FAILED_LOGINS) {
        failedLogins.set(address, failures);
        finish(429, "Too many wrong passwords. Try again in 15 minutes.", { "Retry-After": String(LOGIN_WINDOW_MS / 1000) });
        return false;
      }
      if (!sameSecret(password, dashboardPassword)) {
        if (password) {
          failures.push(now);
          failedLogins.set(address, failures);
          if (failedLogins.size > 10_000) failedLogins.clear();
        }
        finish(401, "Enter the dashboard password (any username).", { "WWW-Authenticate": 'Basic realm="Dashboard", charset="UTF-8"' });
        return false;
      }
      return true;
    };

    if (path === "/admin/broadcast" && dashboardPassword && broadcast) {
      if (!["GET", "HEAD", "POST"].includes(request.method)) return finish(405, "Use GET or POST");
      if (!authorized()) return;
      const page = (status, html) => {
        response.writeHead(status, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Frame-Options": "DENY",
          "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'",
        });
        response.end(request.method === "HEAD" ? undefined : html);
      };
      if (request.method !== "POST") {
        return page(200, renderBroadcastPage({ ...broadcast.info(), csrfToken }));
      }
      // The browser sends the password automatically, so make sure the form
      // came from this page and not from another website.
      const site = request.headers["sec-fetch-site"];
      const origin = request.headers.origin;
      if ((site && site !== "same-origin") || (origin && !sameHost(origin, request.headers.host))) {
        return finish(403, "This form can only be sent from the dashboard.");
      }
      if (!String(request.headers["content-type"] ?? "").startsWith("application/x-www-form-urlencoded")) {
        return finish(415, "Send the form from the dashboard.");
      }
      return readBody(request, MAX_FORM_BYTES)
        .then(async (body) => {
          const form = new URLSearchParams(body.toString("utf8"));
          const values = Object.fromEntries(["send_to", "style", "title", "message", "color", "image"].map((name) => [name, form.get(name) ?? ""]));
          if (!sameSecret(form.get("csrf"), csrfToken)) {
            return page(403, renderBroadcastPage({ ...broadcast.info(), csrfToken, values, notice: { ok: false, text: "The form expired. Reload the page and try again." } }));
          }
          let notice;
          try {
            notice = { ok: true, text: await broadcast.submit(values, { action: form.get("action"), confirmed: form.get("confirm") === "yes" }) };
          } catch (error) {
            notice = { ok: false, text: error.message };
          }
          return page(notice.ok ? 200 : 400, renderBroadcastPage({ ...broadcast.info(), csrfToken, values, notice }));
        })
        .catch((error) => finish(error.status ?? 400, error.message));
    }

    if (path === "/admin" && dashboardPassword && getDashboardData) {
      if (request.method !== "GET" && request.method !== "HEAD") return finish(405, "Use GET");
      if (!authorized()) return;
      Promise.resolve(getDashboardData())
        .then((data) => {
          response.writeHead(200, {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            "X-Frame-Options": "DENY",
            "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
          });
          response.end(request.method === "HEAD" ? undefined : renderDashboard(data));
        })
        .catch((error) => {
          log.error(`Couldn't build the dashboard: ${error.message}`);
          finish(500, "Couldn't build the dashboard.");
        });
      return;
    }
    finish(404, "Not found");
  });
  // Drop slow or idle connections instead of holding them open.
  server.headersTimeout = 10_000;
  server.requestTimeout = 15_000;
  server.keepAliveTimeout = 5_000;
  server.maxHeadersCount = 50;
  server.on("error", (error) => log.error(`Web server error: ${error.message}`));
  server.listen(port, () => {
    const parts = [];
    if (getPublicData) parts.push("public page at /");
    if (dashboardPassword) parts.push("dashboard at /admin");
    if (onGitHubSetup) parts.push(`GitHub setup at ${githubSetupPath}`);
    if (voteSecret) parts.push(`votes at ${VOTE_PATH}`);
    log.info(`Web server on port ${server.address().port}: ${parts.join(", ")}.`);
  });
  return server;
}

function handleVote(request, response, finish, { voteSecret, onVote, log }) {
  if (request.method !== "POST") return finish(405, "Use POST");
  if (!sameSecret(request.headers.authorization, voteSecret)) return finish(401, "Wrong secret");
  let size = 0;
  const chunks = [];
  request.on("data", (chunk) => {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      finish(413, "Too large");
      request.destroy();
      return;
    }
    chunks.push(chunk);
  });
  request.on("end", () => {
    if (response.writableEnded) return;
    let vote;
    try {
      vote = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      return finish(400, "Invalid JSON");
    }
    if (typeof vote?.id !== "string" || !/^\d{15,22}$/.test(vote.id)) {
      return finish(400, "Missing voter id");
    }
    finish(200, "OK");
    Promise.resolve(onVote({ id: vote.id, username: typeof vote.username === "string" ? vote.username : null }))
      .catch((error) => log.error(`Couldn't handle a vote: ${error.message}`));
  });
}

module.exports = { startWebServer, renderDashboard, renderPublicPage, renderBroadcastPage, VOTE_PATH };

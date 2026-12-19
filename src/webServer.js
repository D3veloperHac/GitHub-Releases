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
  <p class="sub">Up for ${escapeHtml(duration(data.uptimeMs))} · last check ${escapeHtml(ago(data.lastCheckAt, now))} · updates every minute</p>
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

function startWebServer({ port, voteSecret = null, onVote = () => {}, dashboardPassword = null, getDashboardData = null, getPublicData = null, githubSetupPath = null, onGitHubSetup = null, log = console }) {
  // Wrong dashboard passwords per address, to slow down guessing.
  const failedLogins = new Map();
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
    if (path === "/admin" && dashboardPassword && getDashboardData) {
      if (request.method !== "GET" && request.method !== "HEAD") return finish(405, "Use GET");
      const [scheme, encoded] = String(request.headers.authorization ?? "").split(" ");
      const password = scheme === "Basic" && encoded ? Buffer.from(encoded, "base64").toString("utf8").split(":").slice(1).join(":") : "";
      const address = request.socket.remoteAddress ?? "unknown";
      const now = Date.now();
      const failures = (failedLogins.get(address) ?? []).filter((time) => now - time < LOGIN_WINDOW_MS);
      if (failures.length >= MAX_FAILED_LOGINS) {
        failedLogins.set(address, failures);
        return finish(429, "Too many wrong passwords. Try again in 15 minutes.", { "Retry-After": String(LOGIN_WINDOW_MS / 1000) });
      }
      if (!sameSecret(password, dashboardPassword)) {
        if (password) {
          failures.push(now);
          failedLogins.set(address, failures);
          if (failedLogins.size > 10_000) failedLogins.clear();
        }
        return finish(401, "Enter the dashboard password (any username).", { "WWW-Authenticate": 'Basic realm="Dashboard", charset="UTF-8"' });
      }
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

module.exports = { startWebServer, renderDashboard, renderPublicPage, VOTE_PATH };

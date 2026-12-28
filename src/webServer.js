const http = require("node:http");
const crypto = require("node:crypto");
const { serveAsset } = require("./site");
const { messagePage } = require("./site/views");
const { handleGitHubWebhook, WEBHOOK_PATH } = require("./webhook");

const VOTE_PATH = "/votes/discordbotlist";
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

/**
 * The bot's small web server, on one port (hosts like Bot-Hosting.net give one):
 *  - /, /status, /terms, /privacy  the public site (src/site), unless turned off
 *  - /dashboard           the dashboard for server managers (src/panel), when Discord sign-in is set up
 *  - /admin               the admin dashboard (src/dashboard), when a password is set
 *  - /github/setup        where GitHub sends people after /github connect
 *  - POST /github/webhook     GitHub telling the bot a watched repository changed
 *  - POST /votes/discordbotlist  discordbotlist.com vote webhooks
 */
function startWebServer({ port, voteSecret = null, onVote = () => {}, dashboard = null, panel = null, site = null, brand = {}, githubSetupPath = null, onGitHubSetup = null, githubWebhook = null, log = console }) {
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
    if (serveAsset(request, response, path)) {
      return;
    }

    if (githubSetupPath && onGitHubSetup && path === githubSetupPath) {
      if (request.method !== "GET") return finish(405, "Use GET");
      const query = new URL(request.url, "http://localhost").searchParams;
      Promise.resolve(onGitHubSetup(query))
        .catch((error) => {
          log.warn?.(`GitHub connection failed: ${error.message}`);
          return { ok: false, message: error.message };
        })
        .then(({ ok, message, link = null }) => {
          response.writeHead(ok ? 200 : 400, {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            "Referrer-Policy": "no-referrer",
            "X-Frame-Options": "DENY",
            "Content-Security-Policy": "default-src 'none'; style-src 'self'; font-src 'self'; img-src https://cdn.discordapp.com; base-uri 'none'; form-action 'none'",
          });
          response.end(messagePage(ok ? "GitHub connected" : "Couldn't connect GitHub", message, { ok, ...brand, link }));
        });
      return;
    }
    if (githubWebhook && path === WEBHOOK_PATH) {
      return handleGitHubWebhook(request, response, { ...githubWebhook, log });
    }
    if (path === VOTE_PATH && voteSecret) {
      return handleVote(request, response, finish, { voteSecret, onVote, log });
    }
    if (site && site.has(path)) {
      void site.handle(request, response, path);
      return;
    }
    if (dashboard && (path === "/admin" || path.startsWith("/admin/"))) {
      return dashboard.handle(request, response);
    }
    if (panel && (path === "/dashboard" || path.startsWith("/dashboard/"))) {
      return panel.handle(request, response);
    }
    if (site && (request.method === "GET" || request.method === "HEAD")) {
      void site.notFound(request, response);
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
    if (site) parts.push("public site at /");
    if (panel) parts.push("dashboard at /dashboard");
    if (dashboard) parts.push("admin at /admin");
    if (onGitHubSetup) parts.push(`GitHub setup at ${githubSetupPath}`);
    if (githubWebhook) parts.push(`GitHub webhooks at ${WEBHOOK_PATH}`);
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

module.exports = { startWebServer, VOTE_PATH, WEBHOOK_PATH };

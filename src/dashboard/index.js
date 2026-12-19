const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const views = require("./views");
const { ANNOUNCEMENT_KINDS } = require("./source");

const COOKIE = "ghr_admin";
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SESSIONS = 50;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILED_LOGINS = 10;
// Across every address, so changing the forwarded address doesn't get around the limit.
const MAX_FAILED_LOGINS_TOTAL = 100;
const MAX_FORM_BYTES = 40_000;

const HTML_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Frame-Options": "DENY",
  // With "no-referrer", browsers send "Origin: null" on form posts, which the same-site check refuses.
  // "same-origin" still sends nothing to other sites.
  "Referrer-Policy": "same-origin",
  "Content-Security-Policy": [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' https: data:",
    "connect-src 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
  ].join("; "),
};

const ACTIVITY_FILTERS = {
  announcements: [...ANNOUNCEMENT_KINDS, "edited"],
  errors: ["error", "recovered"],
  servers: ["joined", "left", "github"],
  updates: ["broadcast"],
};

function sameSecret(given, expected) {
  const a = crypto.createHash("sha256").update(String(given ?? "")).digest();
  const b = crypto.createHash("sha256").update(String(expected ?? "")).digest();
  return crypto.timingSafeEqual(a, b);
}

function parseCookies(header) {
  const cookies = {};
  for (const part of String(header ?? "").split(";")) {
    const index = part.indexOf("=");
    if (index > 0) {
      cookies[part.slice(0, index).trim()] = part.slice(index + 1).trim();
    }
  }
  return cookies;
}

function readBody(request, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(Object.assign(new Error("That's too long."), { status: 413 }));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
  });
}

/** Whether a form's Origin is this site, as the browser saw it (also behind a proxy such as Caddy). */
function sameSite(origin, request, publicHost) {
  let host;
  try {
    host = new URL(origin).host;
  } catch {
    return false;
  }
  const forwarded = String(request.headers["x-forwarded-host"] ?? "").split(",")[0].trim();
  return [request.headers.host, forwarded, publicHost].some((allowed) => allowed && allowed === host);
}

/**
 * Who is signing in, for the wrong-password limit. Behind a proxy such as Caddy
 * every request comes from the proxy, so use the address it adds last to
 * X-Forwarded-For (a client can only fake the ones before it).
 */
function clientAddress(request) {
  const socket = request.socket.remoteAddress ?? "unknown";
  const forwarded = String(request.headers["x-forwarded-for"] ?? "").split(",").map((part) => part.trim()).filter(Boolean).at(-1);
  return forwarded ? `${forwarded} via ${socket}` : socket;
}

/** Only redirect back to dashboard pages, never somewhere else. */
function safeBack(value, fallback) {
  return typeof value === "string" && /^\/admin(\/[\w\-/]*)?(\?[\w=&%-]*)?$/.test(value) ? value : fallback;
}

/**
 * The admin dashboard at /admin: a sign-in page and a session cookie, pages
 * about servers, watches, activity, logs and the system, and a few actions.
 */
function createDashboard({ password, source, submitUpdate = null, publicUrl = null, log = console }) {
  let publicHost = null;
  try {
    publicHost = publicUrl ? new URL(publicUrl).host : null;
  } catch {}
  const assets = {
    "/admin/assets/dashboard.css": { type: "text/css; charset=utf-8", body: fs.readFileSync(path.join(__dirname, "assets", "dashboard.css")) },
    "/admin/assets/dashboard.js": { type: "text/javascript; charset=utf-8", body: fs.readFileSync(path.join(__dirname, "assets", "dashboard.js")) },
  };
  const sessions = new Map(); // token → { expires, csrf, flash }
  const failedLogins = new Map();
  let allFailures = [];

  function getSession(request) {
    const token = parseCookies(request.headers.cookie)[COOKIE];
    if (!token || !/^[a-f0-9]{64}$/.test(token)) {
      return null;
    }
    const session = sessions.get(token);
    if (!session || session.expires < Date.now()) {
      sessions.delete(token);
      return null;
    }
    return { token, ...session, data: session };
  }

  function cookie(request, value, maxAge) {
    const secure = request.headers["x-forwarded-proto"] === "https" || request.socket.encrypted ? "; Secure" : "";
    return `${COOKIE}=${value}; Path=/admin; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
  }

  function context(session, currentPath) {
    const notice = session.data.flash ?? null;
    session.data.flash = null;
    return { summary: source.summary(), csrf: session.csrf, notice, path: currentPath };
  }

  function loginFailures(address) {
    const now = Date.now();
    const failures = (failedLogins.get(address) ?? []).filter((at) => now - at < LOGIN_WINDOW_MS);
    failedLogins.set(address, failures);
    allFailures = allFailures.filter((at) => now - at < LOGIN_WINDOW_MS);
    return failures;
  }

  async function handle(request, response, url) {
    const pathname = url.pathname.replace(/\/+$/, "") || "/";
    const send = (status, body, headers = {}) => {
      response.writeHead(status, { ...HTML_HEADERS, ...headers });
      response.end(request.method === "HEAD" ? undefined : body);
    };
    const redirect = (location, headers = {}) => {
      response.writeHead(303, { Location: location, "Cache-Control": "no-store", ...headers });
      response.end();
    };
    const json = (status, body) => {
      response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      response.end(JSON.stringify(body));
    };

    const asset = assets[pathname];
    if (asset) {
      response.writeHead(200, { "Content-Type": asset.type, "Cache-Control": "public, max-age=86400" });
      response.end(request.method === "HEAD" ? undefined : asset.body);
      return;
    }

    if (!["GET", "HEAD", "POST"].includes(request.method)) {
      response.writeHead(405, { "Content-Type": "text/plain; charset=utf-8", Allow: "GET, HEAD, POST" });
      response.end("Method not allowed");
      return;
    }

    if (request.method === "POST") {
      // The session cookie is sent automatically, so only accept forms from these pages.
      const site = request.headers["sec-fetch-site"];
      const origin = request.headers.origin;
      if ((site && site !== "same-origin") || (origin && !sameSite(origin, request, publicHost))) {
        response.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
        response.end("This form can only be sent from the dashboard.");
        return;
      }
      if (!String(request.headers["content-type"] ?? "").startsWith("application/x-www-form-urlencoded")) {
        response.writeHead(415, { "Content-Type": "text/plain; charset=utf-8" });
        response.end("Send the form from the dashboard.");
        return;
      }
    }

    if (pathname === "/admin/login") {
      const bot = source.summary().bot;
      if (request.method !== "POST") {
        return getSession(request) ? redirect("/admin") : send(200, views.loginPage({ botName: bot.name, avatarUrl: bot.avatarUrl }));
      }
      const address = clientAddress(request);
      const failures = loginFailures(address);
      if (failures.length >= MAX_FAILED_LOGINS || allFailures.length >= MAX_FAILED_LOGINS_TOTAL) {
        return send(429, views.loginPage({ botName: bot.name, avatarUrl: bot.avatarUrl, error: "Too many wrong passwords. Try again in 15 minutes.", locked: true }), { "Retry-After": String(LOGIN_WINDOW_MS / 1000) });
      }
      const form = new URLSearchParams(await readBody(request, 4000));
      if (!sameSecret(form.get("password"), password)) {
        failures.push(Date.now());
        allFailures.push(Date.now());
        if (failedLogins.size > 10_000) failedLogins.clear();
        log.warn?.(`Dashboard: wrong password from ${address}`);
        return send(401, views.loginPage({ botName: bot.name, avatarUrl: bot.avatarUrl, error: "That password isn't right." }));
      }
      failedLogins.delete(address);
      if (sessions.size >= MAX_SESSIONS) {
        const oldest = [...sessions.entries()].sort((a, b) => a[1].expires - b[1].expires)[0];
        sessions.delete(oldest[0]);
      }
      const token = crypto.randomBytes(32).toString("hex");
      sessions.set(token, { expires: Date.now() + SESSION_MS, csrf: crypto.randomBytes(24).toString("hex"), flash: null });
      log.info(`Dashboard: signed in from ${address}`);
      return redirect("/admin", { "Set-Cookie": cookie(request, token, SESSION_MS / 1000) });
    }

    const session = getSession(request);
    if (!session) {
      if (pathname.startsWith("/admin/api/")) {
        return json(401, { error: "Signed out" });
      }
      return redirect("/admin/login");
    }

    if (request.method === "POST") {
      const form = new URLSearchParams(await readBody(request, MAX_FORM_BYTES));
      if (!sameSecret(form.get("csrf"), session.csrf)) {
        session.data.flash = { ok: false, text: "That form expired. Try again." };
        return redirect(safeBack(form.get("back"), "/admin"));
      }
      const back = (fallback) => safeBack(form.get("back"), fallback);
      const run = async (action, fallback) => {
        try {
          session.data.flash = { ok: true, text: await action() };
        } catch (error) {
          session.data.flash = { ok: false, text: error.message };
        }
        return redirect(back(fallback));
      };
      const id = form.get("id") ?? "";
      switch (pathname) {
        case "/admin/logout":
          sessions.delete(session.token);
          return redirect("/admin/login", { "Set-Cookie": cookie(request, "", 0) });
        case "/admin/actions/check":
          return run(() => source.checkNow(), "/admin");
        case "/admin/actions/leave":
          if (!/^\d{15,22}$/.test(id)) return run(async () => { throw new Error("Unknown server."); }, "/admin/servers");
          return run(() => source.leaveServer(id), "/admin/servers");
        case "/admin/actions/remove-watch":
          return run(() => source.removeWatch(id), "/admin/watches");
        case "/admin/actions/disconnect-github":
          if (!/^\d{15,22}$/.test(id)) return run(async () => { throw new Error("Unknown server."); }, "/admin/servers");
          return run(() => source.disconnectGitHub(id), `/admin/servers/${id}`);
        case "/admin/updates": {
          const values = Object.fromEntries(["send_to", "style", "title", "message", "color", "image"].map((name) => [name, form.get(name) ?? ""]));
          try {
            if (!submitUpdate) throw new Error("Sending updates isn't available.");
            session.data.flash = { ok: true, text: await submitUpdate(values, { action: form.get("action"), confirmed: form.get("confirm") === "yes" }) };
            return redirect("/admin/updates");
          } catch (error) {
            const ctx = { ...context(session, pathname), notice: { ok: false, text: error.message } };
            return send(400, views.updatesPage(source.broadcasts(), ctx, { values }));
          }
        }
        default:
          return send(404, views.notFoundPage(context(session, pathname)));
      }
    }

    if (pathname === "/admin/api/summary") {
      const summary = source.summary();
      return json(200, {
        servers: summary.servers,
        repositories: summary.repositories,
        watches: summary.watches,
        failing: summary.failing,
        announcements24h: summary.announcements24h,
        lastCheckAt: summary.lastCheckAt,
        nextCheckAt: summary.nextCheckAt,
        checking: summary.checking,
        online: summary.online,
        ping: summary.ping,
        uptimeMs: summary.uptimeMs,
        rateRemaining: summary.rate.remaining,
      });
    }
    if (pathname === "/admin/api/logs") {
      const after = Number(url.searchParams.get("after")) || 0;
      return json(200, { lines: source.logs(after) });
    }

    const ctx = context(session, pathname);
    if (pathname === "/admin") {
      const watches = source.watches();
      return send(200, views.overviewPage({
        days: source.activityByDay(14),
        watchTypes: source.watchTypes(),
        events: source.events({ limit: 10 }),
        failing: watches.filter((watch) => watch.error),
      }, ctx));
    }
    if (pathname === "/admin/servers") {
      return send(200, views.serversPage(source.servers(), ctx));
    }
    const serverMatch = pathname.match(/^\/admin\/servers\/(\d{15,22})$/);
    if (serverMatch) {
      const server = source.server(serverMatch[1]);
      return server ? send(200, views.serverPage(server, ctx)) : send(404, views.notFoundPage(ctx));
    }
    if (pathname === "/admin/watches") {
      return send(200, views.watchesPage(source.watches(), ctx, { status: url.searchParams.get("status") }));
    }
    if (pathname === "/admin/activity") {
      const kind = ACTIVITY_FILTERS[url.searchParams.get("kind")] ? url.searchParams.get("kind") : "all";
      const before = Number(url.searchParams.get("before")) || null;
      const events = source.events({ limit: 51, kinds: ACTIVITY_FILTERS[kind] ?? null, before });
      return send(200, views.activityPage(events.slice(0, 50), ctx, { kind, hasMore: events.length > 50 }));
    }
    if (pathname === "/admin/updates") {
      return send(200, views.updatesPage(source.broadcasts(), ctx));
    }
    if (pathname === "/admin/broadcast") {
      return redirect("/admin/updates");
    }
    if (pathname === "/admin/logs") {
      return send(200, views.logsPage(ctx, { level: source.system().logLevel }));
    }
    if (pathname === "/admin/system") {
      return send(200, views.systemPage(source.system(), ctx));
    }
    return send(404, views.notFoundPage(ctx));
  }

  return {
    /** Handles /admin and everything under it. */
    handle(request, response) {
      const url = new URL(request.url ?? "/", "http://localhost");
      handle(request, response, url).catch((error) => {
        log.error(`Dashboard error: ${error.message}`);
        if (!response.headersSent) {
          response.writeHead(error.status ?? 500, { "Content-Type": "text/plain; charset=utf-8" });
          response.end(error.status ? error.message : "Something went wrong. See the bot's log.");
        }
      });
    },
  };
}

module.exports = { createDashboard };

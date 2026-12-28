// The user dashboard at /dashboard: server managers sign in with Discord and
// set the bot up for their servers. The sign-in is stored, so it is still
// there after a restart until it expires or they sign out.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const views = require("./views");
const { PanelError } = require("./service");

const COOKIE = "ghr_session";
const STATE_COOKIE = "ghr_signin";
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SESSIONS = 5000;
const STATE_MS = 10 * 60 * 1000;
const MAX_PENDING = 2000;
const GUILDS_TTL_MS = 2 * 60 * 1000;
const GUILDS_REFRESH_MS = 10 * 1000;
const MAX_FORM_BYTES = 20_000;
const SIGNIN_WINDOW_MS = 10 * 60 * 1000;
const MAX_SIGNINS = 30;
const MAX_SIGNINS_TOTAL = 600;

const HTML_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Frame-Options": "DENY",
  // "same-origin" so form posts carry an Origin the same-site check can read.
  "Referrer-Policy": "same-origin",
  "Content-Security-Policy": [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' https://cdn.discordapp.com data:",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
  ].join("; "),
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
        reject(new PanelError("That form is too long.", 413));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
  });
}

function requestHost(request) {
  return String(request.headers["x-forwarded-host"] ?? "").split(",")[0].trim() || String(request.headers.host ?? "");
}

/** Whether a form's Origin is this site, as the browser saw it (also behind a proxy such as Caddy). */
function sameSite(origin, request, publicHost) {
  let host;
  try {
    host = new URL(origin).host;
  } catch {
    return false;
  }
  return [request.headers.host, requestHost(request), publicHost].some((allowed) => allowed && allowed === host);
}

function clientAddress(request) {
  const socket = request.socket.remoteAddress ?? "unknown";
  const forwarded = String(request.headers["x-forwarded-for"] ?? "").split(",").map((part) => part.trim()).filter(Boolean).at(-1);
  return forwarded ? `${forwarded} via ${socket}` : socket;
}

/** Only dashboard pages are allowed as a place to return to after signing in. */
function safeNext(value) {
  return typeof value === "string" && /^\/dashboard(\/servers\/\d{15,22}(\/watches\/\d{1,12})?)?$/.test(value) ? value : null;
}

/**
 * @param oauth    createDiscordOAuth(): sign in with Discord
 * @param service  createPanelService(): permission checks and settings
 * @param brand    () => the bot's name, avatar and links, for the page
 */
function createPanel({ oauth, service, brand, publicUrl, store = null, log = console }) {
  const publicHost = new URL(publicUrl).host;
  const assets = {
    "/dashboard/assets/panel.css": { type: "text/css; charset=utf-8", body: fs.readFileSync(path.join(__dirname, "assets", "panel.css")) },
    "/dashboard/assets/panel.js": { type: "text/javascript; charset=utf-8", body: fs.readFileSync(path.join(__dirname, "assets", "panel.js")) },
  };
  const sessions = new Map(); // token → session
  const pending = new Map(); // sign-in state → { expires, next, consent }
  const signins = new Map(); // address → recent sign-in times
  let allSignins = [];

  function newToken() {
    return crypto.randomBytes(32).toString("hex");
  }

  function sessionCookies(request, value, maxAgeSeconds) {
    const https = request.headers["x-forwarded-proto"] === "https" || request.socket.encrypted
      || (publicUrl.startsWith("https:") && requestHost(request) === publicHost);
    const secure = https ? "; Secure" : "";
    return [
      `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`,
      // Older sign-ins used a cookie that only went to /dashboard. Clear it so it can't win.
      `${COOKIE}=; Path=/dashboard; HttpOnly; SameSite=Lax; Max-Age=0${secure}`,
    ];
  }

  function cookie(request, name, value, maxAgeSeconds) {
    const https = request.headers["x-forwarded-proto"] === "https" || request.socket.encrypted
      || (publicUrl.startsWith("https:") && requestHost(request) === publicHost);
    const secure = https ? "; Secure" : "";
    const scope = name === STATE_COOKIE ? "/dashboard" : "/";
    return `${name}=${value}; Path=${scope}; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
  }

  function tokenHash(token) {
    return crypto.createHash("sha256").update(token).digest("hex");
  }

  function persist(token, session) {
    store?.saveDashboardSession?.({
      tokenHash: tokenHash(token),
      userId: session.userId,
      user: session.user,
      accessToken: session.accessToken,
      refreshToken: session.refreshToken ?? null,
      csrf: session.csrf,
      expiresAt: session.expires,
    });
  }

  function drop(token) {
    if (!token) return;
    sessions.delete(token);
    store?.deleteDashboardSession?.(tokenHash(token));
  }

  function readSession(token) {
    let session = sessions.get(token);
    if (!session && store?.getDashboardSession) {
      const saved = store.getDashboardSession(tokenHash(token));
      if (saved?.user?.id) {
        session = {
          user: saved.user,
          userId: saved.userId,
          accessToken: saved.accessToken,
          refreshToken: saved.refreshToken,
          expires: saved.expiresAt,
          csrf: saved.csrf,
          guilds: null,
          guildsAt: 0,
          flash: null,
        };
        sessions.set(token, session);
      }
    }
    if (!session) return null;
    session.token = token;
    return session;
  }

  function getSession(request) {
    const token = parseCookies(request.headers.cookie)[COOKIE];
    if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
    const session = readSession(token);
    if (!session) return null;
    if (session.expires < Date.now() && !session.refreshToken) {
      drop(token);
      return null;
    }
    return session;
  }

  async function ensureFresh(session) {
    if (!session || session.expires > Date.now() + 60_000) return session;
    if (!session.refreshToken || typeof oauth.refresh !== "function") {
      drop(session.token);
      return null;
    }
    try {
      const next = await oauth.refresh(session.refreshToken);
      session.accessToken = next.accessToken;
      session.refreshToken = next.refreshToken ?? session.refreshToken;
      session.expires = next.expiresAt;
      session.guilds = null;
      persist(session.token, session);
      return session;
    } catch (error) {
      log.debug?.(`Dashboard: couldn't refresh the sign-in: ${error.message}`);
      drop(session.token);
      return null;
    }
  }

  function prune() {
    const now = Date.now();
    for (const [state, item] of pending) {
      if (item.expires < now) pending.delete(state);
    }
    while (pending.size > MAX_PENDING) {
      pending.delete(pending.keys().next().value);
    }
    if (sessions.size > MAX_SESSIONS) {
      for (const [token, session] of sessions) {
        if (session.expires < Date.now() && !session.refreshToken) drop(token);
      }
      while (sessions.size > MAX_SESSIONS) {
        drop(sessions.keys().next().value);
      }
    }
  }

  function tooManySignins(address) {
    const now = Date.now();
    const recent = (signins.get(address) ?? []).filter((at) => now - at < SIGNIN_WINDOW_MS);
    allSignins = allSignins.filter((at) => now - at < SIGNIN_WINDOW_MS);
    if (recent.length >= MAX_SIGNINS || allSignins.length >= MAX_SIGNINS_TOTAL) {
      return true;
    }
    recent.push(now);
    allSignins.push(now);
    if (signins.size > 10_000) signins.clear();
    signins.set(address, recent);
    return false;
  }

  /** The servers someone is in, from Discord. Cached for a couple of minutes. */
  async function userGuilds(session, { refresh = false } = {}) {
    const age = Date.now() - (session.guildsAt ?? 0);
    if (session.guilds && age < (refresh ? GUILDS_REFRESH_MS : GUILDS_TTL_MS)) {
      return { guilds: session.guilds };
    }
    try {
      session.guilds = await oauth.guilds(session.accessToken);
      session.guildsAt = Date.now();
      return { guilds: session.guilds };
    } catch (error) {
      if (error.status === 401) {
        throw error;
      }
      if (!session.guilds) {
        throw new PanelError(error.message, 503);
      }
      return { guilds: session.guilds, warning: `Couldn't refresh your server list: ${error.message}` };
    }
  }

  function context(session, extra = {}) {
    const flash = session?.flash ?? null;
    if (session) session.flash = null;
    return {
      brand: brand(),
      user: session?.user ?? null,
      csrf: session?.csrf ?? "",
      notice: flash ? { ok: flash.ok, text: flash.text } : null,
      draft: flash?.draft ?? null,
      ...extra,
    };
  }

  async function handle(request, response, url) {
    const pathname = url.pathname.replace(/\/+$/, "") || "/";
    const send = (status, body) => {
      response.writeHead(status, HTML_HEADERS);
      response.end(request.method === "HEAD" ? undefined : body);
    };
    const redirect = (location, cookies = []) => {
      response.writeHead(303, { Location: location, "Cache-Control": "no-store", ...(cookies.length ? { "Set-Cookie": cookies } : {}) });
      response.end();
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

    let session = await ensureFresh(getSession(request));

    if (pathname === "/dashboard/login" && request.method !== "POST") {
      // Sign in on the public address, so the cookies match the address Discord sends people back to.
      if (requestHost(request) !== publicHost && !url.searchParams.has("moved")) {
        const query = new URLSearchParams(url.searchParams);
        query.set("moved", "1");
        return redirect(`${publicUrl}/dashboard/login?${query}`);
      }
      const next = safeNext(url.searchParams.get("next")) ?? "/dashboard";
      if (session) {
        return redirect(next);
      }
      prune();
      const state = newToken();
      const consent = url.searchParams.get("consent") === "1";
      pending.set(state, { expires: Date.now() + STATE_MS, next, consent });
      response.writeHead(302, {
        Location: oauth.authorizeUrl(state, { consent }),
        "Cache-Control": "no-store",
        "Set-Cookie": cookie(request, STATE_COOKIE, state, STATE_MS / 1000),
      });
      response.end();
      return;
    }

    if (pathname === "/dashboard/callback" && request.method !== "POST") {
      const state = url.searchParams.get("state") ?? "";
      const browserState = parseCookies(request.headers.cookie)[STATE_COOKIE] ?? "";
      const item = /^[a-f0-9]{64}$/.test(state) ? pending.get(state) : null;
      const clearState = cookie(request, STATE_COOKIE, "", 0);
      // The state must be one this browser was given, so nobody can sign someone else in.
      if (!item || item.expires < Date.now() || !sameSecret(state, browserState)) {
        return send(400, views.signInPage(context(null), { error: "That sign-in link expired. Try again." }));
      }
      pending.delete(state);
      const error = url.searchParams.get("error");
      if (error) {
        if (!item.consent) {
          // Skipping Discord's screen didn't work (first visit): ask with the screen.
          return redirect(`/dashboard/login?consent=1&next=${encodeURIComponent(item.next)}`, [clearState]);
        }
        const text = error === "access_denied" ? "Signing in was cancelled." : "Discord didn't complete the sign-in. Try again.";
        response.writeHead(400, { ...HTML_HEADERS, "Set-Cookie": clearState });
        response.end(views.signInPage(context(null), { error: text, next: item.next }));
        return;
      }
      const code = url.searchParams.get("code") ?? "";
      if (!code || code.length > 200) {
        return send(400, views.signInPage(context(null), { error: "Discord didn't send a sign-in code. Try again." }));
      }
      const address = clientAddress(request);
      if (tooManySignins(address)) {
        return send(429, views.signInPage(context(null), { error: "Too many sign-ins. Wait a few minutes and try again." }));
      }
      try {
        const token = await oauth.exchange(code);
        const user = await oauth.user(token.accessToken);
        prune();
        if (session) drop(session.token);
        const sessionToken = newToken();
        const expires = Math.min(Date.now() + SESSION_MS, token.expiresAt);
        const created = {
          user,
          userId: user.id,
          accessToken: token.accessToken,
          refreshToken: token.refreshToken ?? null,
          expires,
          csrf: newToken(),
          guilds: null,
          guildsAt: 0,
          flash: null,
        };
        sessions.set(sessionToken, created);
        persist(sessionToken, created);
        log.debug?.("Dashboard: someone signed in");
        const rememberFor = created.refreshToken ? 30 * 24 * 60 * 60 : Math.max(60, Math.floor((expires - Date.now()) / 1000));
        return redirect(item.next, [clearState, ...sessionCookies(request, sessionToken, rememberFor)]);
      } catch (signInError) {
        log.warn?.(`Dashboard: sign-in failed: ${signInError.message}`);
        response.writeHead(502, { ...HTML_HEADERS, "Set-Cookie": clearState });
        response.end(views.signInPage(context(null), { error: signInError.message, next: item.next }));
        return;
      }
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

    if (!session) {
      if (request.method === "POST") {
        return redirect("/dashboard");
      }
      if (pathname === "/dashboard") {
        const expired = url.searchParams.has("expired") ? "Your Discord sign-in expired. Sign in again." : null;
        return send(200, views.signInPage(context(null), { next: safeNext(url.searchParams.get("next")), error: expired }));
      }
      if (safeNext(pathname) || /^\/dashboard\/servers\/\d{15,22}\/github\/connect$/.test(pathname)) {
        return redirect(`/dashboard?next=${encodeURIComponent(safeNext(pathname) ?? pathname.replace(/\/github\/connect$/, ""))}`);
      }
      return send(404, views.signInPage(context(null), { error: "That page doesn't exist." }));
    }

    const signOut = () => {
      drop(session.token);
      return redirect("/dashboard?expired=1", sessionCookies(request, "", 0));
    };
    const serverMatch = pathname.match(/^\/dashboard\/servers\/(\d{15,22})(\/.*)?$/);

    if (request.method === "POST") {
      const form = new URLSearchParams(await readBody(request, MAX_FORM_BYTES));
      if (!sameSecret(form.get("csrf"), session.csrf)) {
        session.flash = { ok: false, text: "That form expired. Try again." };
        return redirect(serverMatch ? `/dashboard/servers/${serverMatch[1]}` : "/dashboard");
      }
      if (pathname === "/dashboard/logout") {
        drop(session.token);
        void oauth.revoke(session.accessToken);
        return redirect("/", sessionCookies(request, "", 0));
      }
      if (!serverMatch) {
        return send(404, views.errorPage(context(session), { title: "Page not found", message: "That page doesn't exist.", status: 404 }));
      }
      const [, guildId, rest = ""] = serverMatch;
      const serverPath = `/dashboard/servers/${guildId}`;
      const watchMatch = rest.match(/^\/watches\/(\d{1,12})(\/remove|\/pause)?$/);
      const run = async (action, back, draft = null) => {
        let access;
        try {
          // Always asks Discord again before changing anything.
          access = await service.access(guildId, session.userId, { force: true });
        } catch (error) {
          session.flash = { ok: false, text: error.message };
          return redirect("/dashboard");
        }
        try {
          session.flash = { ok: true, text: await action(access) };
          return redirect(typeof back === "function" ? back(true) : back);
        } catch (error) {
          if (!(error instanceof PanelError)) {
            log.error(`Dashboard: ${error.stack ?? error.message}`);
          }
          session.flash = { ok: false, text: error instanceof PanelError ? error.message : "Something went wrong. Try again.", draft };
          // A watch that's gone: back to the server's page.
          return redirect(error.status === 404 ? serverPath : typeof back === "function" ? back(false) : back);
        }
      };
      if (rest === "/channel") return run((a) => service.setChannel(a, form.get("channel")), serverPath);
      if (rest === "/updates") return run((a) => service.setUpdates(a, form.get("send_to")), serverPath);
      if (rest === "/github/disconnect") return run((a) => service.disconnectGitHub(a), serverPath);
      if (rest === "/watches") {
        const draft = {
          repository: String(form.get("repository") ?? "").slice(0, 140),
          watch: form.getAll("watch").slice(0, 10),
          channel: form.get("channel") ?? "",
          ping_role: form.get("ping_role") ?? "",
          branch: String(form.get("branch") ?? "").slice(0, 100),
          environment: String(form.get("environment") ?? "").slice(0, 100),
          prereleases: form.get("prereleases") === "on",
        };
        return run((a) => service.addWatches(a, form), (ok) => (ok ? serverPath : `${serverPath}#add`), draft);
      }
      if (watchMatch && watchMatch[2] === "/remove") {
        return run((a) => service.removeWatch(a, watchMatch[1]), serverPath);
      }
      if (watchMatch && watchMatch[2] === "/pause") {
        return run((a) => service.setPaused(a, watchMatch[1], form.get("paused") === "1"), serverPath);
      }
      if (watchMatch) {
        return run((a) => service.updateWatch(a, watchMatch[1], form), (ok) => (ok ? serverPath : `${serverPath}/watches/${watchMatch[1]}`));
      }
      return send(404, views.errorPage(context(session), { title: "Page not found", message: "That page doesn't exist.", status: 404 }));
    }

    try {
      if (pathname === "/dashboard") {
        let result;
        try {
          result = await userGuilds(session, { refresh: url.searchParams.has("refresh") });
        } catch (error) {
          if (error.status === 401) return signOut();
          throw error;
        }
        const ctx = context(session);
        if (result.warning && !ctx.notice) ctx.notice = { ok: false, text: result.warning };
        return send(200, views.serversPage(service.servers(result.guilds), ctx));
      }
      if (serverMatch) {
        const [, guildId, rest = ""] = serverMatch;
        const access = await service.access(guildId, session.userId);
        if (rest === "") {
          return send(200, views.serverPage(service.server(access), context(session)));
        }
        if (rest === "/github/connect") {
          response.writeHead(302, { Location: service.githubConnectUrl(access), "Cache-Control": "no-store" });
          response.end();
          return;
        }
        const watchMatch = rest.match(/^\/watches\/(\d{1,12})$/);
        if (watchMatch) {
          return send(200, views.watchPage(service.watch(access, watchMatch[1]), context(session)));
        }
      }
      return send(404, views.errorPage(context(session), { title: "Page not found", message: "That page doesn't exist.", status: 404 }));
    } catch (error) {
      if (error instanceof PanelError) {
        const titles = { 403: "You can't manage this server", 404: "Not found", 429: "Slow down", 503: "Discord didn't answer" };
        return send(error.status, views.errorPage(context(session), { title: titles[error.status] ?? "Something went wrong", message: error.message, status: error.status }));
      }
      throw error;
    }
  }

  return {
    /** Handles /dashboard and everything under it. */
    handle(request, response) {
      const url = new URL(request.url ?? "/", "http://localhost");
      handle(request, response, url).catch((error) => {
        log.error(`Dashboard error: ${error.message}`);
        if (!response.headersSent) {
          response.writeHead(error.status ?? 500, { "Content-Type": "text/plain; charset=utf-8" });
          response.end(error.status ? error.message : "Something went wrong.");
        }
      });
    },
    /** True when this browser still has a Discord sign-in. */
    hasSession(request) {
      return Boolean(getSession(request));
    },
    /** How many people are signed in (for the admin dashboard). */
    sessionCount() {
      const now = Date.now();
      return [...sessions.values()].filter((session) => session.expires > now).length;
    },
  };
}

module.exports = { createPanel, safeNext };

const fs = require("node:fs");
const path = require("node:path");
const views = require("./views");
const { renderMarkdown } = require("./markdown");

const ROOT = path.resolve(__dirname, "..", "..");
const DATA_TTL_MS = 30_000;

const HTML_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' https://cdn.discordapp.com data:",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; "),
};

const readAsset = (name) => fs.readFileSync(path.join(__dirname, "assets", name));

// The dashboard and the GitHub setup page use these too, so they're always served.
const ASSETS = {
  "/assets/site.css": { type: "text/css; charset=utf-8", body: readAsset("site.css") },
  "/assets/site.js": { type: "text/javascript; charset=utf-8", body: readAsset("site.js") },
  "/assets/motion.js": { type: "text/javascript; charset=utf-8", body: readAsset("motion.js") },
  "/assets/onest.woff2": { type: "font/woff2", body: readAsset("onest.woff2") },
  "/assets/noto-sans-400.woff2": { type: "font/woff2", body: readAsset("noto-sans-400.woff2") },
  "/assets/noto-sans-500.woff2": { type: "font/woff2", body: readAsset("noto-sans-500.woff2") },
  "/assets/noto-sans-600.woff2": { type: "font/woff2", body: readAsset("noto-sans-600.woff2") },
};

const DOCUMENTS = { "/terms": "TERMS.md", "/privacy": "PRIVACY.md" };
const DOCUMENT_LINKS = { "TERMS.md": "/terms", "PRIVACY.md": "/privacy" };

function readDocument(file) {
  try {
    return renderMarkdown(fs.readFileSync(path.join(ROOT, file), "utf8"), { links: DOCUMENT_LINKS });
  } catch {
    return null;
  }
}

/** Serves the site's assets (CSS, script and font). Returns true when it handled the request. */
function serveAsset(request, response, pathname) {
  const asset = ASSETS[pathname];
  if (!asset) return false;
  response.writeHead(200, { "Content-Type": asset.type, "Cache-Control": "public, max-age=86400" });
  response.end(request.method === "HEAD" ? undefined : asset.body);
  return true;
}

/**
 * The public site: the home page at /, the status page, the Terms and Privacy
 * pages, a 404 page, robots.txt and a favicon. `getData` returns public
 * numbers and links only; it's called at most every 30 seconds.
 */
function createSite({ getData, signedIn = () => false, log = console }) {
  const documents = Object.fromEntries(Object.entries(DOCUMENTS).map(([route, file]) => [route, readDocument(file)]).filter(([, doc]) => doc));
  let cached = null;

  async function data() {
    if (!cached || Date.now() - cached.at > DATA_TTL_MS) {
      cached = { at: Date.now(), value: await getData() };
    }
    return cached.value;
  }

  function sendHtml(request, response, status, html, maxAge = 60) {
    const cache = status === 200 && maxAge > 0 ? `public, max-age=${maxAge}` : "private, no-store";
    response.writeHead(status, { ...HTML_HEADERS, "Cache-Control": cache });
    response.end(request.method === "HEAD" ? undefined : html);
  }

  return {
    /** Whether this path is one of the site's pages. */
    has(pathname) {
      return pathname === "/" || pathname === "/install" || pathname === "/status" || pathname === "/status.json" || pathname === "/robots.txt" || pathname === "/favicon.ico" || Boolean(documents[pathname]);
    },
    async handle(request, response, pathname) {
      if (request.method !== "GET" && request.method !== "HEAD") {
        response.writeHead(405, { "Content-Type": "text/plain; charset=utf-8", Allow: "GET, HEAD" });
        response.end("Use GET");
        return;
      }
      try {
        if (pathname === "/robots.txt") {
          response.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=86400" });
          response.end("User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /dashboard\nDisallow: /github/\n");
          return;
        }
        const value = await data();
        if (pathname === "/favicon.ico") {
          response.writeHead(value.avatarUrl ? 302 : 404, value.avatarUrl ? { Location: value.avatarUrl, "Cache-Control": "public, max-age=86400" } : {});
          response.end();
          return;
        }
        if (pathname === "/") {
          const loggedIn = Boolean(signedIn(request));
          return sendHtml(request, response, 200, views.homePage({ ...value, signedIn: loggedIn }), 0);
        }
        if (pathname === "/install") {
          const guildId = new URL(request.url, "http://127.0.0.1").searchParams.get("guild_id");
          return sendHtml(request, response, 200, views.installPage(value, { guildId }));
        }
        if (pathname === "/status.json") {
          const body = JSON.stringify(views.statusReport(value));
          response.writeHead(200, {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "public, max-age=30",
            "X-Content-Type-Options": "nosniff",
          });
          response.end(request.method === "HEAD" ? undefined : body);
          return;
        }
        if (pathname === "/status") {
          return sendHtml(request, response, 200, views.statusPage(value), 30);
        }
        return sendHtml(request, response, 200, views.documentPage(documents[pathname], value, pathname), 600);
      } catch (error) {
        log.error(`Couldn't build the page ${pathname}: ${error.message}`);
        if (!response.headersSent) {
          sendHtml(request, response, 500, views.messagePage(
            "This page didn't load",
            "Building it failed on our side. Nothing you did caused it.",
            { ok: false, link: { href: pathname || "/", label: "Try again" } },
          ));
        }
      }
    },
    /** The 404 page, in the site's style. */
    async notFound(request, response) {
      try {
        sendHtml(request, response, 404, views.notFoundPage(await data()));
      } catch {
        response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        response.end("Not found");
      }
    },
  };
}

module.exports = { createSite, serveAsset };

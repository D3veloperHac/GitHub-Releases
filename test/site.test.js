const test = require("node:test");
const assert = require("node:assert/strict");
const { startWebServer } = require("../src/webServer");
const { createSite } = require("../src/site");
const { renderMarkdown } = require("../src/site/markdown");

const quiet = { info() {}, warn() {}, error() {} };
const DAY = 86_400_000;

function publicData(overrides = {}) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return {
    botName: "GitHub Releases", avatarUrl: "https://cdn.discordapp.com/avatars/1/a.png", summary: "Announces <releases>.",
    servers: 1234, repositories: 30, announcements7d: 57, pollIntervalMs: 300_000, uptimeMs: 7_200_000,
    days: Array.from({ length: 14 }, (_, index) => ({ date: today.getTime() - (13 - index) * DAY, total: index % 3, counts: { releases: index % 3 } })),
    commands: [["repo add", "Watch a <repository>"]],
    inviteUrl: "https://discord.com/oauth2/authorize?client_id=1", supportUrl: null, voteUrl: "https://discordbotlist.com/bots/1/upvote",
    sourceUrl: "https://github.com/o/r", publicUrl: "https://bot.example.com",
    ...overrides,
  };
}

async function start(t, options = {}) {
  let calls = 0;
  const site = createSite({ getData: () => { calls++; return publicData(options.data); }, signedIn: options.signedIn ?? (() => false), log: quiet });
  const server = startWebServer({ port: 0, site, log: quiet, ...options.server });
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => server.close());
  return { url: `http://127.0.0.1:${server.address().port}`, calls: () => calls };
}

test("home page shows the bot, live numbers and links, escaped", async (t) => {
  const { url, calls } = await start(t);
  const response = await fetch(url + "/");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-security-policy"), /default-src 'none'/);
  assert.match(response.headers.get("content-security-policy"), /script-src 'self';/, "only the site's own script file");
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  const html = await response.text();
  assert.match(html, /<meta name="description" content="Announces &lt;releases&gt;\.">/);
  assert.match(html, /<link rel="canonical" href="https:\/\/bot\.example\.com\/">/);
  assert.match(html, /<strong data-count>1,234<\/strong> servers follow <strong data-count>30<\/strong> repositories/);
  assert.match(html, /<strong data-count>57<\/strong> announcements this week/);
  assert.match(html, /<time class="discord-time"><\/time>/, "the clock is filled in by the browser");
  assert.doesNotMatch(html, />14:02</);
  assert.match(html, /href="\/install"/);
  assert.doesNotMatch(html, /discord\.com\/oauth2/, "the home page sends people to the install page first");
  assert.match(html, /Watch a &lt;repository&gt;/);
  assert.doesNotMatch(html, /Support server/, "no link set");
  assert.match(html, /Announcements, last 14 days/);
  assert.match(html, /every repository every 5 minutes/);

  assert.doesNotMatch(html, /<script(?![^>]*src=)|\son\w+=/, "nothing inline, which the policy would block");

  for (const [path, type] of [["/assets/site.js", /javascript/], ["/assets/motion.js", /javascript/], ["/assets/onest.woff2", /font\/woff2/], ["/assets/noto-sans-400.woff2", /font\/woff2/], ["/assets/noto-sans-500.woff2", /font\/woff2/], ["/assets/noto-sans-600.woff2", /font\/woff2/]]) {
    const asset = await fetch(url + path);
    assert.equal(asset.status, 200, path);
    assert.match(asset.headers.get("content-type"), type);
  }

  await fetch(url + "/");
  assert.equal(calls(), 1, "numbers are reused for 30 seconds");
  assert.equal((await fetch(url + "/", { method: "HEAD" })).status, 200);
  assert.equal((await fetch(url + "/", { method: "POST" })).status, 405);
});

test("the verified check mark only shows for a verified app", async (t) => {
  const plain = await (await fetch((await start(t)).url + "/")).text();
  assert.doesNotMatch(plain, /verified/i);
  const verified = await (await fetch((await start(t, { data: { verified: true } })).url + "/")).text();
  assert.match(verified, /Is it a verified app\?/);
});

test("home page explains a fortnight with no announcements", async (t) => {
  const { url } = await start(t, { data: { days: [] } });
  const html = await (await fetch(url + "/")).text();
  assert.match(html, /No announcements in the last 14 days/);
  assert.doesNotMatch(html, /class="bars"/);
});

test("terms and privacy pages come from the repository's documents", async (t) => {
  const { url } = await start(t);
  for (const [path, title] of [["/terms", "Terms of Service"], ["/privacy", "Privacy Policy"]]) {
    const response = await fetch(url + path);
    assert.equal(response.status, 200, path);
    const html = await response.text();
    assert.match(html, new RegExp(`<h1>${title}</h1>`));
    assert.match(html, /Last updated/);
    assert.match(html, /<aside class="toc">/);
  }
  const terms = await (await fetch(url + "/terms")).text();
  assert.match(terms, /<a href="\/privacy">Privacy Policy<\/a>/, "links between the documents stay on the site");
});

test("other paths get a 404 page, robots.txt keeps crawlers out of the dashboard", async (t) => {
  const { url } = await start(t);
  const missing = await fetch(url + "/nope");
  assert.equal(missing.status, 404);
  const page = await missing.text();
  assert.match(page, /This page doesn't exist/);
  assert.match(page, /<meta name="robots" content="noindex">/);
  assert.doesNotMatch(page, /rel="canonical"/);
  const robots = await (await fetch(url + "/robots.txt")).text();
  assert.match(robots, /Disallow: \/admin/);
  assert.match(robots, /Disallow: \/dashboard/);
  const icon = await fetch(url + "/favicon.ico", { redirect: "manual" });
  assert.equal(icon.status, 302);
  assert.equal(icon.headers.get("location"), "https://cdn.discordapp.com/avatars/1/a.png");
});

test("the GitHub setup page uses the site's style and escapes the message", async (t) => {
  const { url } = await start(t, {
    server: {
      githubSetupPath: "/github/setup",
      brand: { botName: "GitHub Releases", avatarUrl: null },
      onGitHubSetup: async () => ({ ok: false, message: "Bad <state>" }),
    },
  });
  const response = await fetch(url + "/github/setup?state=x");
  assert.equal(response.status, 400);
  const html = await response.text();
  assert.match(html, /Couldn&#39;t connect GitHub/);
  assert.match(html, /Bad &lt;state&gt;/);
  assert.match(html, /\/assets\/site\.css/);
});

test("the dashboard is linked from the site only when it's on", async (t) => {
  const off = await start(t);
  assert.doesNotMatch(await (await fetch(off.url + "/")).text(), /href="\/dashboard"/);
  const on = await start(t, { data: { dashboardUrl: "/dashboard" } });
  const html = await (await fetch(on.url + "/")).text();
  assert.match(html, /<a class="btn ghost" href="\/dashboard\/login"><svg/, "signed out, the top bar says Log In");
  assert.match(html, />Log In</);
  assert.match(html, /Open the dashboard/);
  assert.match(html, /web dashboard/);
  const signed = await start(t, { data: { dashboardUrl: "/dashboard" }, signedIn: () => true });
  const inHtml = await (await fetch(signed.url + "/")).text();
  assert.match(inHtml, /<a class="btn ghost" href="\/dashboard"><svg/, "signed in, the top bar opens the dashboard");
  assert.match(inHtml, />Dashboard</);
  assert.doesNotMatch(inHtml, />Log In</);
});

test("after connecting GitHub from the dashboard, the page links back to it", async (t) => {
  const { url } = await start(t, {
    server: {
      githubSetupPath: "/github/setup",
      brand: { botName: "GitHub Releases", avatarUrl: null },
      onGitHubSetup: async () => ({ ok: true, message: "Connected acme to Test.", link: { href: "/dashboard/servers/111111111111111111", label: "Back to the dashboard" } }),
    },
  });
  const html = await (await fetch(url + "/github/setup?state=x")).text();
  assert.match(html, /href="\/dashboard\/servers\/111111111111111111"/);
  assert.match(html, /Back to the dashboard/);
  assert.doesNotMatch(html, /close this tab/);
});

test("the install page is where Discord's Add App button goes, then on to Discord", async (t) => {
  const { url } = await start(t);
  const html = await (await fetch(url + "/install")).text();
  assert.match(html, /Add GitHub Releases to your server/);
  assert.match(html, /href="https:\/\/discord\.com\/oauth2\/authorize\?client_id=1"/);
  assert.match(html, /What it asks for/);
  assert.match(html, /doesn't read your messages/);
  assert.match(html, /rel="canonical" href="https:\/\/bot\.example\.com\/install"/);
  assert.match(html, /choose the server on Discord/i);

  const chosen = await (await fetch(url + "/install?guild_id=123456789012345678")).text();
  assert.match(chosen, /guild_id=123456789012345678/);
  assert.match(chosen, /disable_guild_select=true/);
  assert.match(chosen, /The server is already chosen/);

  const ignored = await (await fetch(url + "/install?guild_id=nope")).text();
  assert.doesNotMatch(ignored, /guild_id=/);
  assert.doesNotMatch(ignored, /nope/);
});

test("the home page says posts are instant when webhooks are on", async (t) => {
  const { url } = await start(t, { data: { webhooks: true } });
  const html = await (await fetch(url + "/")).text();
  assert.match(html, /Usually within a few seconds/);
  assert.match(html, /every 5 minutes catches anything a notification misses/);
  assert.doesNotMatch(html, /Posted within seconds/);
  assert.match(html, /class="menu"/);
  assert.match(html, /\/repo pause/);
});

test("markdown keeps only safe links and escapes everything", () => {
  const { html, title, headings } = renderMarkdown("# Title\n\n## One\n\n[ok](https://example.com) [bad](javascript:alert) [doc](PRIVACY.md) <b>x</b> `<i>` **bold** _it_ snake_case_name\n\n| A | B |\n| --- | --- |\n| 1 | <2> |\n\n- item\n  continued", { links: { "PRIVACY.md": "/privacy" } });
  assert.equal(title, "Title");
  assert.deepEqual(headings, [{ id: "one", text: "One" }]);
  assert.match(html, /<a href="https:\/\/example\.com" rel="noreferrer" target="_blank">ok<\/a>/);
  assert.doesNotMatch(html, /javascript/);
  assert.match(html, /<a href="\/privacy">doc<\/a>/);
  assert.match(html, /&lt;b&gt;x&lt;\/b&gt; <code>&lt;i&gt;<\/code> <strong>bold<\/strong> <em>it<\/em> snake_case_name/);
  assert.match(html, /<td>&lt;2&gt;<\/td>/);
  assert.match(html, /<li>item continued<\/li>/);
});

test("the status page explains each state and the JSON stays public", async (t) => {
  const unknown = await start(t);
  const missing = await fetch(unknown.url + "/status");
  assert.equal(missing.status, 200);
  const missingHtml = await missing.text();
  assert.match(missingHtml, /isn&#39;t available yet/);
  assert.match(missingHtml, /No readings yet/);
  assert.match(missingHtml, /href="\/status"/);

  const healthy = {
    online: true, ping: 42, uptimeMs: 3 * 60 * 60 * 1000, pollIntervalMs: 300000,
    lastCheckAt: Date.now() - 60 * 1000, nextCheckAt: Date.now() + 4 * 60 * 1000,
    checking: false, webhooks: true, lastWebhookAt: Date.now() - 30 * 1000,
    watches: 12, failing: 0, announcements24h: 4, announcements7d: 20,
  };
  const up = await start(t, { data: { status: healthy } });
  const page = await fetch(up.url + "/status");
  assert.equal(page.headers.get("cache-control"), "public, max-age=30");
  const html = await page.text();
  assert.match(html, /All systems operational/);
  assert.match(html, /42 ms to Discord/);
  assert.match(html, /All 12 watches checked without an error/);
  assert.match(html, /4 announcements in the last 24 hours/);

  const waiting = await start(t, { data: { status: { ...healthy, lastCheckAt: null, checking: false, nextCheckAt: null } } });
  const waitingHtml = await (await fetch(waiting.url + "/status")).text();
  assert.match(waitingHtml, /No check has finished yet/);
  assert.match(waitingHtml, /Starting up/);
  assert.doesNotMatch(waitingHtml, /Last finished/);

  const empty = await start(t, { data: { status: { ...healthy, watches: 0, failing: 0 } } });
  const emptyHtml = await (await fetch(empty.url + "/status")).text();
  assert.match(emptyHtml, /No repositories are being watched yet/);
  assert.doesNotMatch(emptyHtml, /reported an error/);

  const offline = await start(t, { data: { status: { ...healthy, online: false } } });
  assert.match(await (await fetch(offline.url + "/status")).text(), /on our side/);

  const behind = await start(t, { data: { status: { ...healthy, lastCheckAt: Date.now() - 30 * 60 * 1000, pollIntervalMs: 60 * 1000 } } });
  assert.match(await (await fetch(behind.url + "/status")).text(), /Checks are behind/);

  const big = await start(t, { data: { status: { ...healthy, watches: 20000, failing: 12000, announcements24h: 1000000, announcements7d: 2000000 } } });
  const bigHtml = await (await fetch(big.url + "/status")).text();
  assert.match(bigHtml, /12,000 watches of 20,000/);
  assert.match(bigHtml, /1,000,000 announcements/);

  const jsonResponse = await fetch(up.url + "/status.json");
  assert.equal(jsonResponse.headers.get("content-type"), "application/json; charset=utf-8");
  const json = await jsonResponse.json();
  assert.equal(json.status, "operational");
  assert.equal(json.components.find((item) => item.name === "Discord").status, "ok");
  assert.equal(json.token, undefined);
  const raw = JSON.stringify(json);
  assert.doesNotMatch(raw, /secret|webhook_url|guild_id|access_token/i);
});

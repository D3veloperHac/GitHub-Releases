const test = require("node:test");
const assert = require("node:assert/strict");
const { startWebServer, renderDashboard, VOTE_PATH } = require("../src/webServer");

const quiet = { info() {}, error() {} };

async function start(options) {
  const server = startWebServer({ port: 0, log: quiet, ...options });
  await new Promise((resolve) => server.once("listening", resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

test("vote webhook checks the secret and passes on the voter", async () => {
  const votes = [];
  const { server, url } = await start({ voteSecret: "s3cret", onVote: (v) => votes.push(v) });
  const send = (path, auth, body) => fetch(url + path, {
    method: "POST", headers: auth ? { Authorization: auth } : {}, body: JSON.stringify(body),
  });
  const vote = { id: "123456789012345678", username: "dev", admin: false, avatar: null };
  assert.equal((await send(VOTE_PATH, "wrong", vote)).status, 401);
  assert.equal((await send(VOTE_PATH, null, vote)).status, 401);
  assert.equal((await send("/other", "s3cret", vote)).status, 404);
  assert.equal((await send(VOTE_PATH, "s3cret", { id: "x" })).status, 400);
  assert.equal((await send(VOTE_PATH, "s3cret", vote)).status, 200);
  assert.deepEqual(votes, [{ id: vote.id, username: "dev" }]);
  assert.equal((await fetch(url + "/admin")).status, 404); // no dashboard without a password
  assert.equal((await fetch(url + "/")).status, 404); // no public page unless turned on
  server.close();
});

test("dashboard needs the password and escapes what it shows", async () => {
  const data = {
    botName: "GitHub Releases", servers: 3, uptimeMs: 3_600_000, lastCheckAt: Date.now(),
    watches: [
      { repository: "o/r", watch: "releases", server: "<b>Evil</b>", error: null, checkedAt: Date.now() },
      { repository: "o/x", watch: "tags", server: "Two", error: "GitHub returned 404", checkedAt: null },
    ],
  };
  const { server, url } = await start({ dashboardPassword: "pw", getDashboardData: () => data });
  const auth = (password) => ({ Authorization: `Basic ${Buffer.from(`any:${password}`).toString("base64")}` });

  const denied = await fetch(url + "/admin");
  assert.equal(denied.status, 401);
  assert.match(denied.headers.get("www-authenticate"), /Basic/);
  assert.equal((await fetch(url + "/admin", { headers: auth("nope") })).status, 401);

  const page = await fetch(url + "/admin", { headers: auth("pw") });
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /&lt;b&gt;Evil&lt;\/b&gt;/);
  assert.doesNotMatch(html, /<b>Evil<\/b>/);
  assert.match(html, /GitHub returned 404/);
  assert.match(html, /<div class="value">2<\/div><div class="label">Repositories/);
  assert.equal((await fetch(url + VOTE_PATH, { method: "POST" })).status, 404); // votes off without a secret
  server.close();
});

test("empty dashboard", () => {
  assert.match(renderDashboard({ botName: "B", servers: 0, uptimeMs: 0, watches: [] }), /Nothing is being watched yet/);
});

test("public page shows only public information, with links", async () => {
  const { server, url } = await start({
    dashboardPassword: "pw",
    getDashboardData: () => ({ watches: [] }),
    getPublicData: () => ({
      botName: "GitHub Releases", avatarUrl: "https://cdn.discordapp.com/avatars/1/a.png", summary: "Announces <releases>.",
      servers: 12, repositories: 30, uptimeMs: 7_200_000, lastCheckAt: Date.now(), pollIntervalMs: 300_000,
      commands: [["repo add", "Watch a repository"]],
      inviteUrl: "https://discord.com/oauth2/authorize?client_id=1", supportUrl: null, voteUrl: "https://discordbotlist.com/bots/1/upvote",
      sourceUrl: "https://github.com/o/r",
    }),
  });
  const response = await fetch(url + "/");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /Announces &lt;releases&gt;\./);
  assert.match(html, /<div class="value">12<\/div><div class="label">Servers/);
  assert.match(html, /Online/);
  assert.match(html, /Add to your server/);
  assert.doesNotMatch(html, /Support server/); // no link set
  assert.match(html, /<code>\/repo add<\/code>/);
  assert.equal((await fetch(url + "/admin")).status, 401); // dashboard still private
  server.close();
});

test("the update page needs the password, its form token, and the same site", async () => {
  const submitted = [];
  const broadcast = {
    info: () => ({ servers: 2, preview: { dm: { ownerDms: 2 }, channel: { channels: 1 } }, status: null, owners: 1 }),
    submit: async (values, options) => { submitted.push({ values, options }); return "Sent a test."; },
  };
  const { server, url } = await start({ dashboardPassword: "pw", getDashboardData: () => ({ watches: [] }), broadcast });
  const auth = { Authorization: `Basic ${Buffer.from("any:pw").toString("base64")}` };
  assert.equal((await fetch(`${url}/admin/broadcast`)).status, 401);
  const page = await (await fetch(`${url}/admin/broadcast`, { headers: auth })).text();
  const token = page.match(/name="csrf" value="([^"]+)"/)[1];
  const post = (body, headers = {}) => fetch(`${url}/admin/broadcast`, {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/x-www-form-urlencoded", ...headers },
    body: new URLSearchParams(body).toString(),
  });
  assert.equal((await post({ csrf: "wrong", message: "hi", action: "test" })).status, 403);
  assert.equal((await post({ csrf: token, message: "hi", action: "test" }, { "Sec-Fetch-Site": "cross-site" })).status, 403);
  assert.equal((await post({ csrf: token, message: "hi", action: "test" }, { Origin: "https://evil.example" })).status, 403);
  assert.equal((await post({ csrf: token, message: "hi", action: "test" }, { Origin: "not a url" })).status, 403);
  assert.equal(submitted.length, 0);
  const ok = await post({ csrf: token, message: "<b>hi</b>", action: "send", confirm: "yes" }, { "Sec-Fetch-Site": "same-origin" });
  assert.equal(ok.status, 200);
  const html = await ok.text();
  assert.match(html, /Sent a test\./);
  assert.match(html, /&lt;b&gt;hi&lt;\/b&gt;/, "typed text is escaped when shown again");
  assert.deepEqual(submitted[0].options, { action: "send", confirmed: true });
  server.close();
});

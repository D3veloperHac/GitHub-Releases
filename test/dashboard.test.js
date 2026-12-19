const test = require("node:test");
const assert = require("node:assert/strict");
const { openDatabase, createStore } = require("../src/database");
const { startWebServer } = require("../src/webServer");
const { createDashboard } = require("../src/dashboard");
const { createDashboardSource } = require("../src/dashboard/source");

const quiet = { info() {}, warn() {}, error() {} };
const GUILD = "111111111111111111";
const PASSWORD = "correct-horse-battery-staple";

function fakeClient() {
  const left = [];
  const guild = {
    id: GUILD, name: "<b>Evil</b> Server", ownerId: "222222222222222222", memberCount: 42,
    joinedTimestamp: Date.now() - 1000, iconURL: () => null,
    async leave() { left.push(GUILD); },
  };
  return {
    left,
    user: { id: "333333333333333333", username: "GitHub Releases", displayAvatarURL: () => "https://cdn.discordapp.com/avatars/3/a.png" },
    guilds: { cache: new Map([[GUILD, guild]]) },
    users: { cache: new Map() },
    channels: { cache: new Map([["444444444444444444", { name: "releases" }]]) },
    isReady: () => true,
    ws: { ping: 42 },
  };
}

/** A dashboard on a real web server and an in-memory database, closed when the test ends. */
async function setup(t, { submitUpdate = null, publicUrl = null } = {}) {
  const store = createStore(openDatabase(":memory:"));
  const client = fakeClient();
  const polls = [];
  const poller = { poll: async () => polls.push(Date.now()), status: () => ({ lastPollStartedAt: Date.now() - 2000, lastPollFinishedAt: Date.now() - 1000 }) };
  const source = createDashboardSource({
    client, store, github: { rateLimit: () => ({ limit: 5000, remaining: 4990 }) },
    getPoller: () => poller, config: { dashboardPassword: PASSWORD }, log: quiet,
  });
  const dashboard = createDashboard({ password: PASSWORD, source, submitUpdate, publicUrl, log: quiet });
  const server = startWebServer({ port: 0, dashboard, log: quiet });
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}`;

  const login = (password = PASSWORD, headers = {}) => fetch(`${url}/admin/login`, {
    method: "POST", redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers },
    body: new URLSearchParams({ password }).toString(),
  });
  async function signIn() {
    const response = await login();
    assert.equal(response.status, 303);
    const cookie = response.headers.get("set-cookie").split(";")[0];
    const page = await (await fetch(`${url}/admin`, { headers: { Cookie: cookie } })).text();
    const csrf = page.match(/name="csrf" value="([a-f0-9]+)"/)[1];
    const get = (path, headers = {}) => fetch(url + path, { redirect: "manual", headers: { Cookie: cookie, ...headers } });
    const post = (path, body, headers = {}) => fetch(url + path, {
      method: "POST", redirect: "manual",
      headers: { Cookie: cookie, "Content-Type": "application/x-www-form-urlencoded", ...headers },
      body: new URLSearchParams({ csrf, ...body }).toString(),
    });
    return { cookie, csrf, get, post };
  }
  return { url, store, client, polls, login, signIn };
}

test("dashboard sends you to the sign-in page and hides its data until you sign in", async (t) => {
  const { url } = await setup(t);
  const page = await fetch(`${url}/admin`, { redirect: "manual" });
  assert.equal(page.status, 303);
  assert.equal(page.headers.get("location"), "/admin/login");
  assert.equal((await fetch(`${url}/admin/servers/${GUILD}`, { redirect: "manual" })).status, 303);

  const api = await fetch(`${url}/admin/api/summary`);
  assert.equal(api.status, 401);
  assert.deepEqual(await api.json(), { error: "Signed out" });
  assert.equal((await fetch(`${url}/admin/api/logs`)).status, 401);

  const login = await fetch(`${url}/admin/login`);
  assert.equal(login.status, 200);
  const html = await login.text();
  assert.match(html, /type="password"/);
  assert.doesNotMatch(html, /Evil/, "nothing about servers before signing in");
  assert.match(login.headers.get("content-security-policy"), /script-src 'self'/);
  assert.equal(login.headers.get("x-frame-options"), "DENY");
  assert.equal(login.headers.get("referrer-policy"), "same-origin", "else browsers post forms with Origin: null");

  // The stylesheet and script load without a session, so the sign-in page has them.
  const css = await fetch(`${url}/admin/assets/dashboard.css`);
  assert.equal(css.status, 200);
  assert.match(css.headers.get("content-type"), /text\/css/);
  assert.equal((await fetch(`${url}/admin/assets/nope.js`, { redirect: "manual" })).status, 303, "only the known files");
});

test("signing in sets a private session cookie, and signing out ends it", async (t) => {
  const { url, login, signIn } = await setup(t);
  const wrong = await login("nope");
  assert.equal(wrong.status, 401);
  assert.match(await wrong.text(), /That password isn&#39;t right/);
  assert.equal(wrong.headers.get("set-cookie"), null);

  const right = await login();
  assert.equal(right.status, 303);
  assert.equal(right.headers.get("location"), "/admin");
  const cookie = right.headers.get("set-cookie");
  assert.match(cookie, /^ghr_admin=[a-f0-9]{64}; Path=\/admin; HttpOnly; SameSite=Strict; Max-Age=604800$/);
  assert.match((await login(PASSWORD, { "X-Forwarded-Proto": "https" })).headers.get("set-cookie"), /; Secure$/, "Secure behind HTTPS");

  const session = await signIn();
  assert.equal((await session.get("/admin/login")).status, 303, "already signed in");
  const out = await session.post("/admin/logout", {});
  assert.equal(out.status, 303);
  assert.match(out.headers.get("set-cookie"), /ghr_admin=; .*Max-Age=0/);
  assert.equal((await session.get("/admin")).status, 303, "the old cookie no longer works");
  assert.equal((await fetch(`${url}/admin`, { redirect: "manual", headers: { Cookie: "ghr_admin=" + "a".repeat(64) } })).status, 303, "made-up cookie");
});

test("dashboard locks out repeated wrong passwords", async (t) => {
  const { login } = await setup(t);
  for (let n = 0; n < 10; n++) assert.equal((await login("wrong")).status, 401);
  const locked = await login();
  assert.equal(locked.status, 429);
  assert.equal(locked.headers.get("retry-after"), "900");
  assert.equal(locked.headers.get("x-content-type-options"), "nosniff");
  assert.equal(locked.headers.get("set-cookie"), null);
});

test("behind a proxy, wrong passwords lock out only the address that sent them", async (t) => {
  const { login } = await setup(t);
  const from = (address) => ({ "X-Forwarded-For": address });
  for (let n = 0; n < 10; n++) assert.equal((await login("wrong", from("203.0.113.9"))).status, 401);
  assert.equal((await login(PASSWORD, from("203.0.113.9"))).status, 429);
  assert.equal((await login(PASSWORD, from("198.51.100.4"))).status, 303, "someone else can still sign in");
  assert.equal((await login(PASSWORD, from("198.51.100.4, 203.0.113.9"))).status, 429, "the address the proxy added counts, not ones the client made up");
});

test("every page renders and escapes what it shows", async (t) => {
  const { store, signIn } = await setup(t);
  store.addSubscription(GUILD, "owner/<script>repo", "1", { watch: "releases", channelId: "444444444444444444" });
  store.addSubscription(GUILD, "owner/other", "1", { watch: "tags" });
  store.setChannel(GUILD, "444444444444444444");
  const failing = store.listAllSubscriptions().find((subscription) => subscription.watch === "tags");
  store.recordCheck?.(failing.id, "GitHub returned <404>");
  store.addEvent("releases", { guildId: GUILD, repository: "owner/<script>repo", detail: "v1.<i>0</i>" });
  store.addEvent("joined", { guildId: GUILD });
  const session = await signIn();

  for (const path of ["/admin", "/admin/servers", `/admin/servers/${GUILD}`, "/admin/watches", "/admin/watches?status=failing",
    "/admin/activity", "/admin/activity?kind=announcements", "/admin/updates", "/admin/logs", "/admin/system"]) {
    const response = await session.get(path);
    assert.equal(response.status, 200, path);
    const html = await response.text();
    assert.doesNotMatch(html, /<b>Evil<\/b>|<script>repo|<i>0<\/i>/, `${path} escapes names`);
    assert.match(html, /<nav/, path);
  }
  const overview = await (await session.get("/admin")).text();
  assert.match(overview, /&lt;b&gt;Evil&lt;\/b&gt; Server/);
  const server = await (await session.get(`/admin/servers/${GUILD}`)).text();
  assert.match(server, /owner\/&lt;script&gt;repo/);
  assert.match(server, /#releases/);
  assert.match(await (await session.get("/admin/activity")).text(), /v1\.&lt;i&gt;0&lt;\/i&gt;/);

  assert.equal((await session.get("/admin/servers/999999999999999999")).status, 404);
  assert.equal((await session.get("/admin/nope")).status, 404);
  assert.equal((await session.get("/admin/broadcast")).headers.get("location"), "/admin/updates");

  const summary = await (await session.get("/admin/api/summary")).json();
  assert.equal(summary.servers, 1);
  assert.equal(summary.watches, 2);
  assert.equal(summary.online, true);
  assert.equal(summary.ping, 42);
  assert.ok(Array.isArray((await (await session.get("/admin/api/logs?after=0")).json()).lines));
});

test("dashboard forms need their token and must come from the dashboard itself", async (t) => {
  const { store, polls, signIn } = await setup(t, { publicUrl: "https://bot.example.com" });
  store.addSubscription(GUILD, "owner/repo", "1");
  const [watch] = store.listAllSubscriptions();
  const session = await signIn();

  const forged = await session.post("/admin/actions/remove-watch", { id: watch.id, csrf: "f".repeat(48) });
  assert.equal(forged.status, 303);
  assert.equal(store.listAllSubscriptions().length, 1, "wrong token: nothing removed");
  assert.match(await (await session.get("/admin")).text(), /That form expired/);

  assert.equal((await session.post("/admin/actions/remove-watch", { id: watch.id }, { "Sec-Fetch-Site": "cross-site" })).status, 403);
  assert.equal((await session.post("/admin/actions/remove-watch", { id: watch.id }, { Origin: "https://evil.example" })).status, 403);
  assert.equal((await session.post("/admin/actions/remove-watch", { id: watch.id }, { Origin: "not a url" })).status, 403);
  const json = await session.get("/admin/actions/check", {});
  assert.notEqual(json.status, 200, "actions are POST only");
  assert.equal(store.listAllSubscriptions().length, 1);

  // Behind a proxy the browser's Origin is the public address, not the Host the bot sees.
  const check = await session.post("/admin/actions/check", { back: "/admin/system" }, { Origin: "https://bot.example.com", "Sec-Fetch-Site": "same-origin" });
  assert.equal(check.status, 303);
  assert.equal(check.headers.get("location"), "/admin/system", "goes back to the page the button was on");
  assert.equal(polls.length, 1);
  assert.equal((await session.post("/admin/actions/check", { back: "https://evil.example/" })).headers.get("location"), "/admin", "never redirects off the dashboard");

  const removed = await session.post("/admin/actions/remove-watch", { id: watch.id, back: "/admin/watches" }, { "Sec-Fetch-Site": "same-origin" });
  assert.equal(removed.headers.get("location"), "/admin/watches");
  assert.equal(store.listAllSubscriptions().length, 0);
  assert.match(await (await session.get("/admin/watches")).text(), /Removed the releases watch of owner\/repo/);
});

test("dashboard can leave a server and disconnect its GitHub", async (t) => {
  const { store, client, signIn } = await setup(t);
  store.setGuildGitHub(GUILD, { installationId: 1, account: "octo", connectedBy: "1" });
  const session = await signIn();

  assert.equal((await session.post("/admin/actions/leave", { id: "1 OR 1=1" })).headers.get("location"), "/admin/servers");
  assert.deepEqual(client.left, []);

  const disconnected = await session.post("/admin/actions/disconnect-github", { id: GUILD });
  assert.equal(disconnected.headers.get("location"), `/admin/servers/${GUILD}`);
  assert.equal(store.getGuildGitHub(GUILD), null);

  await session.post("/admin/actions/leave", { id: GUILD });
  assert.deepEqual(client.left, [GUILD]);
});

test("the updates page sends through the bot and shows mistakes with what you typed", async (t) => {
  const submitted = [];
  const submitUpdate = async (values, options) => {
    submitted.push({ values, options });
    if (!values.message.trim()) throw new Error("Write a message first.");
    return "Sent a test to 1 owner.";
  };
  const { signIn } = await setup(t, { submitUpdate });
  const session = await signIn();

  const bad = await session.post("/admin/updates", { title: "<b>Hi</b>", message: " ", action: "test" });
  assert.equal(bad.status, 400);
  const html = await bad.text();
  assert.match(html, /Write a message first\./);
  assert.match(html, /value="&lt;b&gt;Hi&lt;\/b&gt;"/, "typed title kept, escaped");

  const sent = await session.post("/admin/updates", { title: "v2", message: "New things", style: "embed", action: "send", confirm: "yes" });
  assert.equal(sent.status, 303);
  assert.equal(sent.headers.get("location"), "/admin/updates");
  assert.deepEqual(submitted[1].options, { action: "send", confirmed: true });
  assert.equal(submitted[1].values.style, "embed");
  assert.match(await (await session.get("/admin/updates")).text(), /Sent a test to 1 owner\./);
});

test("removing a server also deletes its activity log", () => {
  const store = createStore(openDatabase(":memory:"));
  store.addSubscription(GUILD, "owner/repo", "1");
  store.addEvent("releases", { guildId: GUILD, repository: "owner/repo", detail: "v1.0.0" });
  store.addEvent("releases", { guildId: "999999999999999999", repository: "other/repo", detail: "v2.0.0" });
  store.removeGuild(GUILD);
  assert.deepEqual(store.listEvents().map((event) => event.guild_id), ["999999999999999999"]);
});

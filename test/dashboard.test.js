const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { ChannelType, PermissionFlagsBits: P, PermissionsBitField } = require("discord.js");
const { openDatabase, createStore } = require("../src/db");
const { createRepositoryGuard } = require("../src/bot/commands");
const { createPanel, safeNext } = require("../src/dashboard");
const { createPanelService, canManage } = require("../src/dashboard/service");
const { createDiscordOAuth } = require("../src/dashboard/oauth");

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const GUILD = "111111111111111111";
const OTHER = "555555555555555555"; // the user is a member without Manage Server
const STRANGER = "666666666666666666"; // the user isn't a member
const NOT_ADDED = "777777777777777777"; // the bot isn't in it
const USER = "222222222222222222";
const BOT = "333333333333333333";
const RELEASES = "400000000000000001";
const SECRET = "400000000000000002";
const READONLY = "400000000000000003";
const UPDATES_ROLE = "500000000000000001";
const STAFF_ROLE = "500000000000000002";
const BOT_ROLE = "500000000000000003";

const bits = (...flags) => new PermissionsBitField(flags.reduce((all, flag) => all | flag, 0n));

function fakeGuild({ id, name, members }) {
  const guild = { id, name, icon: null, available: true };
  const manager = bits(P.ManageGuild, P.ViewChannel, P.SendMessages);
  const bot = bits(P.ViewChannel, P.SendMessages, P.EmbedLinks);
  const me = { id: BOT, permissions: bot };
  // Per-channel permissions: who can do what there.
  const channel = (channelId, channelName, access, rawPosition) => ({
    id: channelId, name: channelName, type: ChannelType.GuildText, rawPosition, parent: null,
    permissionsFor: (member) => access[member.id] ?? new PermissionsBitField(0n),
  });
  guild.members = {
    cache: new Map(),
    me,
    async fetch({ user }) {
      const member = members.get(user);
      if (!member) throw Object.assign(new Error("Unknown Member"), { status: 404, code: 10007 });
      guild.members.cache.set(user, member);
      return member;
    },
  };
  guild.channels = {
    cache: new Map([
      [RELEASES, channel(RELEASES, "releases", { [USER]: manager, [BOT]: bot }, 1)],
      [SECRET, channel(SECRET, "secret-plans", { [BOT]: bot }, 2)],
      [READONLY, channel(READONLY, "read-only", { [USER]: manager }, 3)],
    ]),
  };
  guild.roles = {
    cache: new Map([
      [id, { id, name: "@everyone", position: 0, managed: false, mentionable: true, color: 0 }],
      [UPDATES_ROLE, { id: UPDATES_ROLE, name: "Updates", position: 3, managed: false, mentionable: true, color: 0x5865f2 }],
      [STAFF_ROLE, { id: STAFF_ROLE, name: "Staff", position: 2, managed: false, mentionable: false, color: 0 }],
      [BOT_ROLE, { id: BOT_ROLE, name: "Some Bot", position: 1, managed: true, mentionable: false, color: 0 }],
    ]),
  };
  return guild;
}

function fakeOAuth() {
  const calls = { revoked: [], exchanged: [] };
  const userGuilds = [
    { id: GUILD, name: "Test", icon: null, owner: false, permissions: P.ManageGuild },
    // Discord's list says these can be managed, but the bot checks for itself.
    { id: OTHER, name: "Other", icon: null, owner: false, permissions: P.ManageGuild },
    { id: STRANGER, name: "Stranger", icon: null, owner: true, permissions: 0n },
    { id: NOT_ADDED, name: "<i>Not added</i>", icon: null, owner: false, permissions: P.Administrator },
    { id: "888888888888888888", name: "Just a member", icon: null, owner: false, permissions: P.SendMessages },
  ];
  return {
    calls,
    authorizeUrl: (state, { consent = false } = {}) => `https://discord.test/authorize?state=${state}${consent ? "&prompt=consent" : ""}`,
    async exchange(code) {
      calls.exchanged.push(code);
      if (code !== "good-code") throw Object.assign(new Error("Discord didn't accept the sign-in. Try again."), { status: 400 });
      return { accessToken: "access-token", expiresAt: Date.now() + 7 * 24 * 3600 * 1000 };
    },
    async user() {
      return { id: USER, username: "alice", globalName: "Alice <script>", avatar: null };
    },
    async guilds() {
      return userGuilds;
    },
    async revoke(token) {
      calls.revoked.push(token);
    },
  };
}

async function setup(t) {
  const store = createStore(openDatabase(":memory:"));
  const managerPermissions = bits(P.ManageGuild, P.ViewChannel, P.SendMessages);
  const user = { id: USER, permissions: managerPermissions };
  const guild = fakeGuild({ id: GUILD, name: "<b>Test</b> Server", members: new Map([[USER, user]]) });
  const other = fakeGuild({ id: OTHER, name: "Other", members: new Map([[USER, { id: USER, permissions: bits(P.ViewChannel) }]]) });
  const stranger = fakeGuild({ id: STRANGER, name: "Stranger", members: new Map() });
  const client = {
    user: { id: BOT, username: "GitHub Releases" },
    guilds: { cache: new Map([[GUILD, guild], [OTHER, other], [STRANGER, stranger]]) },
    users: { cache: new Map() },
  };
  const github = {
    getRepository: async (repository) => ({ private: repository === "me/secret", stargazers_count: 3 }),
    getLatestRelease: async () => ({ id: 7 }),
    getCommits: async (_repository, branch) => [{ sha: `sha-${branch ?? "default"}` }],
    getTags: async () => [{ name: "v1" }],
    getDeployments: async () => [],
    getIssues: async () => [],
    getMergedPulls: async () => [],
  };
  const installs = [];
  const githubApp = { installUrl: (guildId, userId, options) => { installs.push({ guildId, userId, ...options }); return "https://github.test/install"; } };
  const oauth = fakeOAuth();

  let panel = null;
  const server = http.createServer((request, response) => panel.handle(request, response));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}`;
  const service = createPanelService({
    client, store, guard: createRepositoryGuard({ github }), githubApp, clientId: BOT, log: quiet,
  });
  panel = createPanel({
    oauth, service, publicUrl: url, store, log: quiet,
    brand: () => ({ botName: "GitHub Releases", avatarUrl: null, inviteUrl: "https://discord.test/invite" }),
  });

  async function signIn() {
    const login = await fetch(`${url}/dashboard/login?next=/dashboard/servers/${GUILD}`, { redirect: "manual" });
    assert.equal(login.status, 302);
    const state = new URL(login.headers.get("location")).searchParams.get("state");
    const stateCookie = login.headers.get("set-cookie").split(";")[0];
    const callback = await fetch(`${url}/dashboard/callback?code=good-code&state=${state}`, { redirect: "manual", headers: { Cookie: stateCookie } });
    assert.equal(callback.status, 303);
    assert.equal(callback.headers.get("location"), `/dashboard/servers/${GUILD}`);
    const cookie = callback.headers.getSetCookie().find((value) => /^ghr_session=[a-f0-9]{64}/.test(value)).split(";")[0];
    const page = await (await fetch(`${url}/dashboard`, { headers: { Cookie: cookie } })).text();
    const csrf = page.match(/name="csrf" value="([a-f0-9]+)"/)[1];
    const get = (path, headers = {}) => fetch(url + path, { redirect: "manual", headers: { Cookie: cookie, ...headers } });
    const post = (path, body, headers = {}) => fetch(url + path, {
      method: "POST", redirect: "manual",
      headers: { Cookie: cookie, "Content-Type": "application/x-www-form-urlencoded", ...headers },
      body: (body instanceof URLSearchParams ? new URLSearchParams([["csrf", csrf], ...body]) : new URLSearchParams({ csrf, ...body })).toString(),
    });
    // After a form: the page it redirected to, with its notice.
    const follow = async (response) => (await get(response.headers.get("location").split("#")[0])).text();
    return { cookie, csrf, get, post, follow };
  }

  return { url, store, client, guild, user, oauth, installs, signIn, restart() {
    panel = createPanel({
      oauth, service, publicUrl: url, store, log: quiet,
      brand: () => ({ botName: "GitHub Releases", avatarUrl: null, inviteUrl: "https://discord.test/invite" }),
    });
  } };
}

test("signed out, the dashboard shows the sign-in page and hides everything else", async (t) => {
  const { url, store } = await setup(t);
  const page = await fetch(`${url}/dashboard`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /Sign in with Discord/);
  assert.match(html, /href="\/dashboard\/login"/);
  assert.equal(page.headers.get("cache-control"), "no-store");
  assert.equal(page.headers.get("x-frame-options"), "DENY");
  assert.equal(page.headers.get("referrer-policy"), "same-origin");
  assert.match(page.headers.get("content-security-policy"), /form-action 'self'/);
  assert.match(page.headers.get("content-security-policy"), /frame-ancestors 'none'/);

  const server = await fetch(`${url}/dashboard/servers/${GUILD}`, { redirect: "manual" });
  assert.equal(server.status, 303);
  assert.equal(server.headers.get("location"), `/dashboard?next=${encodeURIComponent(`/dashboard/servers/${GUILD}`)}`);
  const next = await (await fetch(`${url}${server.headers.get("location")}`)).text();
  assert.match(next, new RegExp(`/dashboard/login\\?next=${encodeURIComponent(`/dashboard/servers/${GUILD}`)}`));

  const post = await fetch(`${url}/dashboard/servers/${GUILD}/channel`, {
    method: "POST", redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `channel=${RELEASES}`,
  });
  assert.equal(post.status, 303);
  assert.equal(store.getChannel(GUILD), null);
  assert.equal((await fetch(`${url}/dashboard/assets/panel.css`)).status, 200);
});

test("signing in needs the state this browser was given, and works once", async (t) => {
  const { url, oauth } = await setup(t);
  const login = await fetch(`${url}/dashboard/login`, { redirect: "manual" });
  assert.equal(login.status, 302);
  const location = new URL(login.headers.get("location"));
  const state = location.searchParams.get("state");
  assert.match(state, /^[a-f0-9]{64}$/);
  const setCookie = login.headers.get("set-cookie");
  assert.match(setCookie, /^ghr_signin=[a-f0-9]{64}; Path=\/dashboard; HttpOnly; SameSite=Lax; Max-Age=600/);
  const stateCookie = setCookie.split(";")[0];

  // Someone else's state (login CSRF), or none at all.
  const noCookie = await fetch(`${url}/dashboard/callback?code=good-code&state=${state}`, { redirect: "manual" });
  assert.equal(noCookie.status, 400);
  assert.match(await noCookie.text(), /expired/);
  assert.deepEqual(oauth.calls.exchanged, [], "the code isn't used without the matching cookie");
  const otherLogin = await fetch(`${url}/dashboard/login`, { redirect: "manual" });
  const otherCookie = otherLogin.headers.get("set-cookie").split(";")[0];
  assert.equal((await fetch(`${url}/dashboard/callback?code=good-code&state=${state}`, { redirect: "manual", headers: { Cookie: otherCookie } })).status, 400);

  const bad = await fetch(`${url}/dashboard/callback?code=bad-code&state=${state}`, { redirect: "manual", headers: { Cookie: stateCookie } });
  assert.equal(bad.status, 502);
  assert.equal(bad.headers.getSetCookie().some((value) => value.startsWith("ghr_session=")), false);
  // A state works once.
  const again = await fetch(`${url}/dashboard/callback?code=good-code&state=${state}`, { redirect: "manual", headers: { Cookie: stateCookie } });
  assert.equal(again.status, 400);

  const fresh = await fetch(`${url}/dashboard/login?next=https://evil.example`, { redirect: "manual" });
  const freshState = new URL(fresh.headers.get("location")).searchParams.get("state");
  const ok = await fetch(`${url}/dashboard/callback?code=good-code&state=${freshState}`, { redirect: "manual", headers: { Cookie: fresh.headers.get("set-cookie").split(";")[0] } });
  assert.equal(ok.status, 303);
  assert.equal(ok.headers.get("location"), "/dashboard", "only dashboard pages are allowed after signing in");
  const session = ok.headers.getSetCookie().find((value) => /^ghr_session=[a-f0-9]{64}/.test(value));
  assert.match(session, /^ghr_session=[a-f0-9]{64}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+/);
  assert.ok(ok.headers.getSetCookie().some((value) => value.startsWith("ghr_signin=; ")), "the sign-in cookie is cleared");
});

test("a cancelled first sign-in asks again with Discord's screen, then shows the reason", async (t) => {
  const { url } = await setup(t);
  const login = await fetch(`${url}/dashboard/login?next=/dashboard/servers/${GUILD}`, { redirect: "manual" });
  const state = new URL(login.headers.get("location")).searchParams.get("state");
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const retry = await fetch(`${url}/dashboard/callback?error=access_denied&state=${state}`, { redirect: "manual", headers: { Cookie: cookie } });
  assert.equal(retry.status, 303);
  assert.equal(retry.headers.get("location"), `/dashboard/login?consent=1&next=${encodeURIComponent(`/dashboard/servers/${GUILD}`)}`);

  const consent = await fetch(`${url}${retry.headers.get("location")}`, { redirect: "manual" });
  assert.match(consent.headers.get("location"), /prompt=consent/);
  const consentState = new URL(consent.headers.get("location")).searchParams.get("state");
  const cancelled = await fetch(`${url}/dashboard/callback?error=access_denied&state=${consentState}`, { redirect: "manual", headers: { Cookie: consent.headers.get("set-cookie").split(";")[0] } });
  assert.equal(cancelled.status, 400);
  assert.match(await cancelled.text(), /Signing in was cancelled/);
});

test("signing in on another address moves to the public address first", async (t) => {
  const { url } = await setup(t);
  const moved = await fetch(`${url}/dashboard/login?next=/dashboard`, { redirect: "manual", headers: { "X-Forwarded-Host": "other.example" } });
  assert.equal(moved.status, 303);
  assert.equal(moved.headers.get("location"), `${url}/dashboard/login?next=%2Fdashboard&moved=1`);
  // No redirect loop if the address still doesn't match.
  const again = await fetch(`${url}/dashboard/login?next=/dashboard&moved=1`, { redirect: "manual", headers: { "X-Forwarded-Host": "other.example" } });
  assert.equal(again.status, 302);
});

test("the server list shows servers you can manage, with invite links where the bot is missing", async (t) => {
  const { signIn } = await setup(t);
  const session = await signIn();
  const response = await session.get("/dashboard");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /Alice &lt;script&gt;/, "the user's name is escaped");
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;b&gt;Test&lt;\/b&gt; Server/, "server names are escaped");
  assert.match(html, new RegExp(`href="/dashboard/servers/${GUILD}"`));
  assert.match(html, new RegExp(`href="/dashboard/servers/${OTHER}"`));
  assert.match(html, /&lt;i&gt;Not added&lt;\/i&gt;/);
  assert.match(html, new RegExp(`guild_id=${NOT_ADDED}&amp;disable_guild_select=true`));
  assert.doesNotMatch(html, /Just a member/, "servers without Manage Server aren't listed");
  assert.equal(canManage({ owner: true, permissions: 0n }), true);
  assert.equal(canManage({ owner: false, permissions: P.SendMessages }), false);
});

test("the bot checks Manage Server itself, whatever Discord's server list says", async (t) => {
  const { signIn, store, user } = await setup(t);
  const session = await signIn();
  const other = await session.get(`/dashboard/servers/${OTHER}`);
  assert.equal(other.status, 403);
  assert.match(await other.text(), /Manage Server/);
  assert.equal((await session.get(`/dashboard/servers/${STRANGER}`)).status, 403, "not a member");
  assert.equal((await session.get(`/dashboard/servers/${NOT_ADDED}`)).status, 404, "the bot isn't there");
  assert.equal((await session.get("/dashboard/servers/123")).status, 404);

  const add = await session.post(`/dashboard/servers/${OTHER}/watches`, { repository: "acme/app", watch: "releases" });
  assert.equal(add.status, 303);
  assert.equal(add.headers.get("location"), "/dashboard");
  assert.match(await session.follow(add), /Manage Server/);
  assert.deepEqual(store.listSubscriptions(OTHER), []);
  assert.equal((await session.post(`/dashboard/servers/${OTHER}/channel`, { channel: RELEASES })).status, 303);
  assert.equal(store.getChannel(OTHER), null);

  // Losing the permission takes effect on the next change, without signing out.
  assert.equal((await session.get(`/dashboard/servers/${GUILD}`)).status, 200);
  user.permissions = bits(P.ViewChannel, P.SendMessages);
  await session.post(`/dashboard/servers/${GUILD}/channel`, { channel: RELEASES });
  assert.equal(store.getChannel(GUILD), null);
  assert.equal((await session.get(`/dashboard/servers/${GUILD}`)).status, 403);
});

test("the server page lists only channels you can see and roles that can be pinged", async (t) => {
  const { signIn, store } = await setup(t);
  const session = await signIn();
  store.addSubscription(GUILD, "acme/<app>", 1, { watch: "releases", channelId: SECRET, pingRoleId: UPDATES_ROLE });
  const html = await (await session.get(`/dashboard/servers/${GUILD}`)).text();
  assert.match(html, /#releases/);
  assert.doesNotMatch(html, /secret-plans/, "a channel you can't see isn't named");
  assert.match(html, /a channel you can&#39;t see|a channel you can't see/);
  assert.match(html, new RegExp(`value="${READONLY}" disabled>#read-only \\(bot can&#39;t post here\\)|value="${READONLY}" disabled>#read-only \\(bot can't post here\\)`));
  assert.match(html, /@Updates/);
  assert.match(html, new RegExp(`value="${STAFF_ROLE}" disabled`), "a role you can't ping is disabled");
  assert.doesNotMatch(html, /Some Bot/, "managed roles aren't offered");
  assert.doesNotMatch(html, />@@everyone/);
  assert.match(html, /acme\/&lt;app&gt;|&lt;app&gt;/);
});

test("adding watches uses the same checks as /repo add", async (t) => {
  const { signIn, store } = await setup(t);
  const session = await signIn();
  const form = (fields) => new URLSearchParams(fields);
  const base = `/dashboard/servers/${GUILD}/watches`;

  const add = await session.post(base, form([["repository", "https://github.com/acme/app"], ["watch", "releases"], ["watch", "commits"], ["branch", "main"], ["channel", RELEASES], ["ping_role", UPDATES_ROLE], ["prereleases", "on"]]));
  assert.equal(add.status, 303);
  assert.equal(add.headers.get("location"), `/dashboard/servers/${GUILD}`);
  assert.match(await session.follow(add), /Now watching <strong>acme\/app<\/strong> for releases and commits/);
  const [releases, commits] = store.listSubscriptions(GUILD);
  assert.equal(releases.watch, "releases");
  assert.equal(releases.last_release_id, 7);
  assert.equal(releases.channel_id, RELEASES);
  assert.equal(releases.ping_role_id, UPDATES_ROLE);
  assert.equal(releases.added_by, USER);
  assert.equal(releases.branch, null, "branch only applies to commits");
  assert.equal(commits.watch, "commits");
  assert.equal(commits.branch, "main");
  assert.equal(commits.checkpoint, "sha-main");

  const expectError = async (fields, pattern) => {
    const response = await session.post(base, form(fields));
    assert.equal(response.status, 303);
    assert.equal(response.headers.get("location"), `/dashboard/servers/${GUILD}#add`);
    assert.match(await session.follow(response), pattern);
  };
  await expectError([["repository", "acme/app"], ["watch", "releases"]], /already has releases/);
  await expectError([["repository", "not a repo"], ["watch", "releases"]], /owner\/name/);
  await expectError([["repository", "acme/tool"]], /Tick at least one/);
  await expectError([["repository", "acme/tool"], ["watch", "tags"], ["channel", SECRET]], /Choose a channel from the list/);
  await expectError([["repository", "acme/tool"], ["watch", "tags"], ["channel", READONLY]], /View Channel/);
  await expectError([["repository", "acme/tool"], ["watch", "tags"], ["channel", "999999999999999999"]], /Choose a channel from the list/);
  await expectError([["repository", "acme/tool"], ["watch", "tags"], ["ping_role", STAFF_ROLE]], /isn&#39;t mentionable|isn't mentionable/);
  await expectError([["repository", "acme/tool"], ["watch", "tags"], ["ping_role", GUILD]], /@everyone/);
  await expectError([["repository", "acme/tool"], ["watch", "tags"], ["ping_role", BOT_ROLE]], /managed by an integration/);
  // A private repository the bot's token can see stays hidden from untrusted servers.
  await expectError([["repository", "me/secret"], ["watch", "releases"]], /was not found or is not accessible/);
  assert.equal(store.listSubscriptions(GUILD).length, 2);

  // The form keeps what was typed after an error.
  const response = await session.post(base, form([["repository", "acme/<tool>"], ["watch", "tags"]]));
  const html = await session.follow(response);
  assert.match(html, /value="acme\/&lt;tool&gt;"/);
});

test("watch settings: saved like /repo settings, only for this server's watches", async (t) => {
  const { signIn, store } = await setup(t);
  const session = await signIn();
  store.addSubscription(GUILD, "acme/app", 1, { watch: "releases" });
  store.addSubscription(OTHER, "acme/app", 1, { watch: "releases" });
  const [mine] = store.listSubscriptions(GUILD);
  const [theirs] = store.listSubscriptions(OTHER);

  const page = await session.get(`/dashboard/servers/${GUILD}/watches/${mine.id}`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /name="filter"/);
  assert.match(html, /name="title"/);
  assert.doesNotMatch(html, /name="digest"/, "releases have no digest");
  assert.doesNotMatch(html, /name="branch"/);

  // Another server's watch can't be read or changed through this server.
  assert.equal((await session.get(`/dashboard/servers/${GUILD}/watches/${theirs.id}`)).status, 404);
  const sneaky = await session.post(`/dashboard/servers/${GUILD}/watches/${theirs.id}`, { channel: RELEASES, filter: "x" });
  assert.equal(sneaky.status, 303);
  assert.equal(store.getSubscriptionById(theirs.id).filter, null);
  await session.post(`/dashboard/servers/${GUILD}/watches/${theirs.id}/remove`, {});
  assert.ok(store.getSubscriptionById(theirs.id), "not removed");

  const save = await session.post(`/dashboard/servers/${GUILD}/watches/${mine.id}`, {
    channel: RELEASES, ping_role: UPDATES_ROLE, threads: "on", filter: " v* ", title: "{name} is out!", color: "#5865F2", notes: "short",
  });
  assert.equal(save.status, 303);
  assert.equal(save.headers.get("location"), `/dashboard/servers/${GUILD}`);
  assert.match(await session.follow(save), /Saved the <strong>releases<\/strong> settings/);
  const saved = store.getSubscriptionById(mine.id);
  assert.equal(saved.channel_id, RELEASES);
  assert.equal(saved.ping_role_id, UPDATES_ROLE);
  assert.equal(saved.threads, true);
  assert.equal(saved.filter, "v*");
  assert.equal(saved.title, "{name} is out!");
  assert.equal(saved.color, 0x5865f2);
  assert.equal(saved.notes, "short");
  assert.equal(saved.include_prereleases, false, "the pre-releases box was unticked");

  // Bad values are refused and nothing changes.
  const bad = await session.post(`/dashboard/servers/${GUILD}/watches/${mine.id}`, { channel: RELEASES, ping_role: UPDATES_ROLE, color: "blue" });
  assert.equal(bad.headers.get("location"), `/dashboard/servers/${GUILD}/watches/${mine.id}`);
  assert.match(await session.follow(bad), /hex colour/);
  assert.equal(store.getSubscriptionById(mine.id).color, 0x5865f2);
  await session.post(`/dashboard/servers/${GUILD}/watches/${mine.id}`, { channel: RELEASES, title: "bad\u0007title" });
  assert.equal(store.getSubscriptionById(mine.id).title, "{name} is out!");
  store.updateSubscriptionById(mine.id, { title: "<b>{version}</b>" });
  const titled = await session.get(`/dashboard/servers/${GUILD}/watches/${mine.id}`);
  assert.match(titled.headers.get("content-security-policy"), /script-src 'self';/);
  assert.match(await titled.text(), /&lt;b&gt;v2\.4\.0&lt;\/b&gt;<\/span>/, "the example post shows the custom title, escaped");

  // A channel you can't see stays as it is when you save other settings, but can't be chosen.
  store.updateSubscriptionById(mine.id, { channel_id: SECRET });
  await session.post(`/dashboard/servers/${GUILD}/watches/${mine.id}`, { channel: SECRET, filter: "v2*" });
  assert.equal(store.getSubscriptionById(mine.id).channel_id, SECRET);
  assert.equal(store.getSubscriptionById(mine.id).filter, "v2*");
  store.updateSubscriptionById(mine.id, { channel_id: RELEASES });
  const hidden = await session.post(`/dashboard/servers/${GUILD}/watches/${mine.id}`, { channel: SECRET });
  assert.match(await session.follow(hidden), /Choose a channel from the list/);
  assert.equal(store.getSubscriptionById(mine.id).channel_id, RELEASES);

  // Turning on DMs sends them to whoever turned them on.
  await session.post(`/dashboard/servers/${GUILD}/watches/${mine.id}`, { channel: RELEASES, dm: "on" });
  assert.equal(store.getSubscriptionById(mine.id).dm, true);
  assert.equal(store.getSubscriptionById(mine.id).added_by, USER);

  const remove = await session.post(`/dashboard/servers/${GUILD}/watches/${mine.id}/remove`, {});
  assert.match(await session.follow(remove), /Stopped watching/);
  assert.equal(store.getSubscriptionById(mine.id), null);
});

test("changing a commits branch records a new starting point", async (t) => {
  const { signIn, store } = await setup(t);
  const session = await signIn();
  store.addSubscription(GUILD, "acme/app", null, { watch: "commits", checkpoint: "old" });
  const [watch] = store.listSubscriptions(GUILD);
  await session.post(`/dashboard/servers/${GUILD}/watches/${watch.id}`, { branch: "dev", digest: "daily" });
  const saved = store.getSubscriptionById(watch.id);
  assert.equal(saved.branch, "dev");
  assert.equal(saved.checkpoint, "sha-dev");
  assert.equal(saved.digest, "daily");
  const bad = await session.post(`/dashboard/servers/${GUILD}/watches/${watch.id}`, { branch: "../bad" });
  assert.match(await session.follow(bad), /valid branch/);
});

test("server settings: channel, bot updates and GitHub", async (t) => {
  const { signIn, store, installs } = await setup(t);
  const session = await signIn();
  const channel = await session.post(`/dashboard/servers/${GUILD}/channel`, { channel: RELEASES });
  assert.match(await session.follow(channel), /Announcements will be posted in <strong>#releases<\/strong>/);
  assert.equal(store.getChannel(GUILD), RELEASES);
  await session.post(`/dashboard/servers/${GUILD}/channel`, { channel: SECRET });
  assert.equal(store.getChannel(GUILD), RELEASES);

  await session.post(`/dashboard/servers/${GUILD}/updates`, { send_to: "off" });
  assert.equal(store.getUpdatesSetting(GUILD), "off");
  await session.post(`/dashboard/servers/${GUILD}/updates`, { send_to: "everyone" });
  assert.equal(store.getUpdatesSetting(GUILD), "off");
  await session.post(`/dashboard/servers/${GUILD}/updates`, { send_to: "default" });
  assert.equal(store.getUpdatesSetting(GUILD), null);

  const connect = await session.get(`/dashboard/servers/${GUILD}/github/connect`);
  assert.equal(connect.status, 302);
  assert.equal(connect.headers.get("location"), "https://github.test/install");
  assert.deepEqual(installs, [{ guildId: GUILD, userId: USER, fromDashboard: true }]);
  assert.equal((await session.get(`/dashboard/servers/${OTHER}/github/connect`)).status, 403);

  store.setGuildGitHub(GUILD, { installationId: 5, account: "acme", connectedBy: USER });
  assert.match(await (await session.get(`/dashboard/servers/${GUILD}`)).text(), /Connected to <strong>acme<\/strong> by you/);
  await session.post(`/dashboard/servers/${GUILD}/github/disconnect`, {});
  assert.equal(store.getGuildGitHub(GUILD), null);
});

test("forms need the session's token and must come from the dashboard", async (t) => {
  const { url, signIn, store } = await setup(t);
  const session = await signIn();
  const raw = (headers, body) => fetch(`${url}/dashboard/servers/${GUILD}/channel`, {
    method: "POST", redirect: "manual",
    headers: { Cookie: session.cookie, "Content-Type": "application/x-www-form-urlencoded", ...headers },
    body,
  });
  assert.equal((await raw({}, `channel=${RELEASES}`)).status, 303);
  assert.equal(store.getChannel(GUILD), null, "no token");
  assert.equal((await raw({}, `csrf=${"0".repeat(64)}&channel=${RELEASES}`)).status, 303);
  assert.equal(store.getChannel(GUILD), null, "wrong token");
  assert.equal((await session.post(`/dashboard/servers/${GUILD}/channel`, { channel: RELEASES }, { "Sec-Fetch-Site": "cross-site" })).status, 403);
  assert.equal((await session.post(`/dashboard/servers/${GUILD}/channel`, { channel: RELEASES }, { Origin: "https://evil.example" })).status, 403);
  assert.equal((await raw({ "Content-Type": "text/plain" }, `csrf=${session.csrf}&channel=${RELEASES}`)).status, 415);
  assert.equal(store.getChannel(GUILD), null);
  assert.equal((await session.post(`/dashboard/servers/${GUILD}/channel`, { channel: RELEASES }, { Origin: url })).status, 303);
  assert.equal(store.getChannel(GUILD), RELEASES);
});

test("a sign-in is remembered after a restart", async (t) => {
  const { signIn, restart } = await setup(t);
  const session = await signIn();
  restart();
  const page = await session.get("/dashboard");
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Alice/);
});

test("signing out ends the session and revokes the Discord token", async (t) => {
  const { signIn, oauth } = await setup(t);
  const session = await signIn();
  const out = await session.post("/dashboard/logout", {});
  assert.equal(out.status, 303);
  assert.equal(out.headers.get("location"), "/");
  assert.match(out.headers.get("set-cookie"), /^ghr_session=; Path=\/; HttpOnly; SameSite=Lax; Max-Age=0/);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(oauth.calls.revoked, ["access-token"]);
  const after = await session.get(`/dashboard/servers/${GUILD}`);
  assert.equal(after.status, 303, "the old cookie no longer works");
});

test("only dashboard pages are allowed as the page after signing in", () => {
  assert.equal(safeNext("/dashboard"), "/dashboard");
  assert.equal(safeNext(`/dashboard/servers/${GUILD}`), `/dashboard/servers/${GUILD}`);
  assert.equal(safeNext(`/dashboard/servers/${GUILD}/watches/12`), `/dashboard/servers/${GUILD}/watches/12`);
  for (const value of ["//evil.example", "https://evil.example", "/dashboard/../admin", "/dashboardx", "/admin", null, "/dashboard?x=1"]) {
    assert.equal(safeNext(value), null, String(value));
  }
});

test("Discord OAuth client: authorize link, code exchange and server list", async () => {
  const requests = [];
  const fetchImpl = async (url, options = {}) => {
    requests.push({ url, options });
    const respond = (status, body) => ({ ok: status < 400, status, headers: new Headers(), json: async () => body });
    if (url.endsWith("/oauth2/token")) return respond(200, { access_token: "abc", expires_in: 3600, scope: "guilds identify" });
    if (url.endsWith("/users/@me")) return respond(200, { id: USER, username: "alice", global_name: "Alice", avatar: "0123456789abcdef0123456789abcdef" });
    if (url.includes("/users/@me/guilds")) return respond(200, [{ id: GUILD, name: "Test", icon: null, owner: false, permissions: "32" }, { id: "nope" }]);
    return respond(401, {});
  };
  const oauth = createDiscordOAuth({ clientId: BOT, clientSecret: "shh", redirectUri: "https://bot.example/dashboard/callback", fetchImpl });
  const link = new URL(oauth.authorizeUrl("state123"));
  assert.equal(link.origin + link.pathname, "https://discord.com/oauth2/authorize");
  assert.equal(link.searchParams.get("scope"), "identify guilds");
  assert.equal(link.searchParams.get("redirect_uri"), "https://bot.example/dashboard/callback");
  assert.equal(link.searchParams.get("state"), "state123");
  assert.equal(link.searchParams.get("prompt"), "none");
  assert.equal(new URL(oauth.authorizeUrl("s", { consent: true })).searchParams.get("prompt"), "consent");

  const token = await oauth.exchange("the-code");
  assert.equal(token.accessToken, "abc");
  const exchange = requests[0];
  assert.equal(exchange.options.method, "POST");
  assert.equal(exchange.options.headers.Authorization, `Basic ${Buffer.from(`${BOT}:shh`).toString("base64")}`);
  assert.equal(new URLSearchParams(exchange.options.body).get("redirect_uri"), "https://bot.example/dashboard/callback");
  assert.deepEqual(await oauth.user("abc"), { id: USER, username: "alice", globalName: "Alice", avatar: "0123456789abcdef0123456789abcdef" });
  assert.deepEqual(await oauth.guilds("abc"), [{ id: GUILD, name: "Test", icon: null, owner: false, permissions: 32n }]);
  assert.equal(requests.at(-1).options.headers.Authorization, "Bearer abc");

  const narrow = createDiscordOAuth({
    clientId: BOT, clientSecret: "shh", redirectUri: "https://bot.example/dashboard/callback",
    fetchImpl: async () => ({ ok: true, status: 200, headers: new Headers(), json: async () => ({ access_token: "abc", scope: "identify" }) }),
  });
  await assert.rejects(narrow.exchange("code"), /server list/);
});

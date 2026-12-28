const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const Database = require("better-sqlite3");
const { openDatabase, createStore } = require("../src/db");
const { createPoller, starMilestone, matchesGlob, hasLabel, isNoiseCommit } = require("../src/bot/poller");
const { createReleaseMessage, messageText } = require("../src/bot/format");
const { createAppJwt, signState, verifyState } = require("../src/github/app");

const quiet = { info() {}, warn() {}, error() {} };

function fakeChannel() {
  const channel = {
    id: "chan-1",
    sent: [],
    threads: [],
    edits: [],
    isTextBased: () => true,
    async send(message) {
      const id = `m${channel.sent.length + 1}`;
      channel.sent.push(message);
      return {
        id,
        channelId: channel.id,
        startThread: async (options) => { channel.threads.push(options.name); },
      };
    },
    messages: { fetch: async (id) => ({ id, edit: async (message) => { channel.edits.push({ id, message }); } }) },
  };
  return channel;
}

function setup(github, { users = {} } = {}) {
  const store = createStore(openDatabase(":memory:"));
  store.setChannel("g", "chan-1");
  const channel = fakeChannel();
  const client = {
    channels: { fetch: async () => channel },
    users: { fetch: async (id) => ({ id, createDM: async () => (users[id] ??= fakeChannel()) }) },
  };
  const poller = createPoller({ canUsePrivateRepositories: () => true, client, store, github, logger: quiet });
  return { store, poller, channel, users };
}

test("helpers: star milestones, globs, labels and noise commits", () => {
  assert.equal(starMilestone(9), 0);
  assert.equal(starMilestone(120), 100);
  assert.equal(starMilestone(2600), 2500);
  assert.equal(starMilestone(34_000), 30_000);
  assert.ok(matchesGlob("v*", "v1.2.0"));
  assert.ok(!matchesGlob("v*", "nightly-1"));
  assert.ok(matchesGlob("nightly-*, v?.*", "v1.0"));
  assert.ok(matchesGlob(null, "anything"));
  assert.ok(hasLabel("bug, Feature", [{ name: "feature" }]));
  assert.ok(!hasLabel("bug", [{ name: "docs" }]));
  assert.ok(isNoiseCommit({ commit: { message: "chore: bump deps" } }));
  assert.ok(isNoiseCommit({ commit: { message: "Fix [skip ci]" } }));
  assert.ok(isNoiseCommit({ author: { login: "dependabot[bot]" }, commit: { message: "Bump x" } }));
  assert.ok(!isNoiseCommit({ author: { login: "dev" }, commit: { message: "Fix crash" } }));
});

test("issues watch announces new issues that have the filter label", async () => {
  let issues = [{ number: 3, title: "Old", html_url: "https://github.com/o/r/issues/3", labels: [] }];
  const { store, poller, channel } = setup({ getIssues: async () => issues });
  store.addSubscription("g", "o/r", null, { watch: "issues", checkpoint: "3" });
  store.updateSubscription("g", "o/r", "issues", { filter: "bug" });
  issues = [
    { number: 5, title: "Crash", html_url: "https://github.com/o/r/issues/5", labels: [{ name: "bug" }] },
    { number: 4, title: "Question", html_url: "https://github.com/o/r/issues/4", labels: [] },
    ...issues,
  ];
  await poller.poll();
  assert.equal(channel.sent.length, 1);
  assert.match(messageText(channel.sent[0]), /#5 Crash/);
  assert.equal(store.getSubscription("g", "o/r", "issues").checkpoint, "5");
});

test("pulls watch announces merged PRs and can skip bots", async () => {
  const pulls = [
    { number: 2, title: "Bump", merged_at: "2026-01-02T00:00:00Z", html_url: "https://github.com/o/r/pull/2", user: { login: "dependabot[bot]", type: "Bot" } },
    { number: 1, title: "Feature", merged_at: "2026-01-01T12:00:00Z", html_url: "https://github.com/o/r/pull/1", user: { login: "dev" } },
  ];
  const { store, poller, channel } = setup({ getMergedPulls: async () => pulls });
  store.addSubscription("g", "o/r", null, { watch: "pulls", checkpoint: String(Date.parse("2026-01-01T00:00:00Z")) });
  store.updateSubscription("g", "o/r", "pulls", { skip_bots: true });
  await poller.poll();
  assert.equal(channel.sent.length, 1);
  assert.match(messageText(channel.sent[0]), /#1 Feature/);
});

test("files only waits for files, tag filters skip, and threads are opened", async () => {
  const fresh = new Date().toISOString();
  let releases = [{ id: 2, tag_name: "v2", published_at: fresh, assets: [], html_url: "https://github.com/o/r/releases/2" }];
  const { store, poller, channel } = setup({
    getNewReleases: async () => releases,
    getRecentReleases: async () => releases,
  });
  store.addSubscription("g", "o/r", 1);
  store.updateSubscription("g", "o/r", "releases", { files_only: true, threads: true, filter: "v*" });
  await poller.poll();
  assert.equal(channel.sent.length, 0);
  assert.equal(store.getSubscription("g", "o/r", "releases").last_release_id, 1, "retried later");

  releases = [{ ...releases[0], assets: [{ name: "app.zip", size: 10, browser_download_url: "https://example.com/app.zip" }] }];
  await poller.poll();
  assert.equal(channel.sent.length, 1);
  assert.deepEqual(channel.threads, ["v2 discussion"]);

  releases = [{ id: 3, tag_name: "nightly", published_at: fresh, assets: [{ name: "a.zip" }] }];
  await poller.poll();
  assert.equal(channel.sent.length, 1, "filtered out");
  assert.equal(store.getSubscription("g", "o/r", "releases").last_release_id, 3);
});

test("an edited release updates its announcement", async () => {
  let release = { id: 2, tag_name: "v2", body: "First notes", html_url: "https://github.com/o/r/releases/2", assets: [] };
  let newReleases = [release];
  const { store, poller, channel } = setup({
    getNewReleases: async () => newReleases,
    getRecentReleases: async () => [release],
  });
  store.addSubscription("g", "o/r", 1);
  await poller.poll();
  assert.equal(channel.sent.length, 1);
  newReleases = [];
  await poller.poll();
  assert.equal(channel.edits.length, 0, "nothing changed");
  release = { ...release, body: "Fixed notes" };
  await poller.poll();
  assert.equal(channel.edits.length, 1);
  assert.equal(channel.edits[0].id, "m1");
  assert.match(messageText(channel.edits[0].message), /Fixed notes/);
  await poller.poll();
  assert.equal(channel.edits.length, 1, "edited once");
});

test("digest queues items and posts one summary when due", async () => {
  let tags = [{ name: "v1" }];
  const { store, poller, channel } = setup({ getTags: async () => tags });
  store.addSubscription("g", "o/r", null, { watch: "tags", checkpoint: JSON.stringify(["v1"]) });
  store.updateSubscription("g", "o/r", "tags", { digest: "daily" });
  tags = [{ name: "v3" }, { name: "v2" }, { name: "v1" }];
  await poller.poll();
  assert.equal(channel.sent.length, 0);
  const id = store.getSubscription("g", "o/r", "tags").id;
  assert.equal(store.listDigestItems(id).length, 2);

  store.updateSubscriptionById(id, { last_digest_at: Date.now() - 25 * 60 * 60 * 1000 });
  await poller.poll();
  assert.equal(channel.sent.length, 1);
  assert.match(messageText(channel.sent[0]), /Daily digest: 2 tags/);
  assert.equal(store.listDigestItems(id).length, 0);
});

test("star milestones are sent by DM to whoever added the watch", async () => {
  let stars = 95;
  const { store, poller, channel, users } = setup({ getRepository: async () => ({ private: false, stargazers_count: stars }) });
  store.addSubscription("g", "o/r", null, { watch: "stars", checkpoint: "50", addedBy: "123456789012345678", dm: true });
  await poller.poll();
  assert.equal(users["123456789012345678"]?.sent.length ?? 0, 0);
  stars = 104;
  await poller.poll();
  assert.equal(channel.sent.length, 0);
  assert.match(messageText(users["123456789012345678"].sent[0]), /reached 100 stars/);
});

test("message templates: colour, title and notes", () => {
  const release = { tag_name: "v1", name: "Big update", body: "a\nb\nc\nd\ne\nf\ng\nh", html_url: "https://github.com/o/r/releases/1" };
  const custom = createReleaseMessage("o/r", release, { style: { color: 0x123456, notes: "short", title: "{name} is out!" } });
  const container = custom.components.find((part) => part.type === 17);
  assert.equal(container.accent_color, 0x123456);
  assert.match(messageText(custom), /Big update is out!/);
  assert.doesNotMatch(messageText(custom), /\nh\n/);
  const hidden = createReleaseMessage("o/r", release, { style: { notes: "hidden" } });
  assert.doesNotMatch(messageText(hidden), /\na\nb/);
});

test("older databases get the new columns", () => {
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE guild_settings (guild_id TEXT PRIMARY KEY, channel_id TEXT);
    CREATE TABLE subscriptions (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, repository TEXT NOT NULL,
      watch TEXT NOT NULL DEFAULT 'releases', last_release_id INTEGER, branch TEXT, environment TEXT, channel_id TEXT,
      ping_role_id TEXT, include_prereleases INTEGER NOT NULL DEFAULT 1, checkpoint TEXT, last_checked_at INTEGER, last_error TEXT,
      UNIQUE (guild_id, repository, watch));
    INSERT INTO guild_settings VALUES ('g', 'c');
    INSERT INTO subscriptions (guild_id, repository) VALUES ('g', 'o/r');`);
  db.close = () => {};
  const columns = db.prepare("PRAGMA table_info(subscriptions)").all().map((column) => column.name);
  assert.ok(!columns.includes("digest"));
  // openDatabase opens by path, so check the upgrade with a file.
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ghr-")), "old.db");
  const old = new Database(file);
  old.exec(db.prepare("SELECT group_concat(sql, ';') AS sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").get().sql);
  old.exec("INSERT INTO guild_settings VALUES ('g', 'c'); INSERT INTO subscriptions (guild_id, repository) VALUES ('g', 'o/r');");
  old.close();
  const store = createStore(openDatabase(file));
  const subscription = store.getSubscription("g", "o/r");
  assert.equal(subscription.threads, false);
  assert.equal(subscription.digest, null);
  store.close();
});

test("GitHub App: signed state and app JWT", () => {
  const state = signState("secret", { guildId: "123456789012345678", userId: "223456789012345678" });
  assert.deepEqual(verifyState("secret", state), { guildId: "123456789012345678", userId: "223456789012345678", fromDashboard: false });
  const fromDashboard = signState("secret", { guildId: "123456789012345678", userId: "223456789012345678", fromDashboard: true });
  assert.equal(verifyState("secret", fromDashboard).fromDashboard, true);
  assert.equal(verifyState("other", state), null);
  const [body, mac] = state.split(".");
  assert.equal(verifyState("secret", `${body}x.${mac}`), null);
  assert.equal(verifyState("secret", state, Date.now() + 16 * 60 * 1000), null, "expired");

  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwt = createAppJwt(42, privateKey.export({ type: "pkcs1", format: "pem" }));
  const [header, payload, signature] = jwt.split(".");
  assert.ok(crypto.verify("RSA-SHA256", Buffer.from(`${header}.${payload}`), publicKey, Buffer.from(signature, "base64url")));
  assert.equal(JSON.parse(Buffer.from(payload, "base64url")).iss, "42");
});

test("LOG_LEVEL=all shows trace lines; other levels hide them", () => {
  const { addTimestamps } = require("../src/logging");
  const make = (level) => {
    const lines = [];
    const target = { log: (...args) => lines.push(args.join(" ")), info() {}, warn() {}, error() {}, debug() {} };
    addTimestamps(target, { LOG_LEVEL: level });
    target.trace("detail");
    return lines;
  };
  assert.match(make("all")[0], /\[TRACE\] detail/);
  assert.deepEqual(make("debug"), []);
});

test("bot updates: checks, message styles, and who gets them", async () => {
  const { normalizeBroadcast, buildBroadcastMessage, createBroadcaster } = require("../src/bot/broadcast");
  assert.throws(() => normalizeBroadcast({ message: "  " }), /Write a message/);
  assert.throws(() => normalizeBroadcast({ message: "x", imageUrl: "http://x" }), /https/);
  assert.throws(() => normalizeBroadcast({ message: "x".repeat(3000) }), /Use an embed/);
  assert.throws(() => normalizeBroadcast({ style: "embed", message: "x", color: "red" }), /hex/);

  const text = buildBroadcastMessage(normalizeBroadcast({ title: "News", message: "Hello @everyone" }));
  assert.match(text.content, /^## News\nHello @everyone\n-# GitHub Releases update/);
  assert.deepEqual(text.allowedMentions, { parse: [] });
  const embed = buildBroadcastMessage(normalizeBroadcast({ style: "embed", title: "News", message: "Hi", color: "#123456", imageUrl: "https://x.example/a.png" }));
  assert.equal(embed.embeds[0].color, 0x123456);
  assert.equal(embed.embeds[0].image.url, "https://x.example/a.png");

  // Servers: A (owner 1, has a channel), B (owner 1 again), C (owner 2, opted out), D (owner 3, wants DMs).
  const store = createStore(openDatabase(":memory:"));
  store.setChannel("A", "chan-A");
  store.setUpdatesSetting("C", "off");
  store.setUpdatesSetting("D", "dm");
  const dms = [];
  const posts = [];
  const guilds = new Map(["A", "B", "C", "D"].map((id, index) => [id, { id, name: id, ownerId: ["1", "1", "2", "3"][index] }]));
  const client = {
    user: { id: "bot" },
    guilds: { cache: guilds },
    channels: { fetch: async (id) => ({ id, isTextBased: () => true, permissionsFor: () => ({ has: () => true }), send: async () => posts.push(id) }) },
    users: { fetch: async (id) => ({ id, send: async () => dms.push(id) }) },
  };
  const broadcaster = createBroadcaster({ client, store, logger: quiet, delayMs: 0 });
  assert.deepEqual(broadcaster.preview("channel"), { servers: 4, channels: 1, ownerDms: 2, off: 1 });

  const { total, done } = broadcaster.start(normalizeBroadcast({ message: "Hi" }), { target: "channel", by: "test" });
  assert.equal(total, 4);
  assert.throws(() => broadcaster.start(normalizeBroadcast({ message: "again" })), /still being sent/);
  await done;
  assert.deepEqual(posts, ["chan-A"]);
  assert.deepEqual(dms.sort(), ["1", "3"], "owner 1 gets one DM for B; C opted out");
  const status = broadcaster.status();
  assert.equal(status.running, false);
  assert.equal(status.sent, 3);
  assert.equal(status.skipped, 1);

  dms.length = 0;
  await broadcaster.start(normalizeBroadcast({ message: "Hi" }), { target: "dm" }).done;
  assert.deepEqual(dms.sort(), ["1", "3"], "one DM per owner");
});

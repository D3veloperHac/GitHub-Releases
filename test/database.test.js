const test = require("node:test");
const assert = require("node:assert/strict");
const { openDatabase, createStore } = require("../src/database");

test("repositories can be added before a channel is configured and duplicates are ignored", () => {
  const db = openDatabase(":memory:");
  const store = createStore(db);

  assert.equal(store.addSubscription("guild-1", "owner/repo", 123), true);
  assert.equal(store.addSubscription("guild-1", "OWNER/REPO", 456), false);
  assert.equal(store.getChannel("guild-1"), null);
  assert.deepEqual(
    store.listSubscriptions("guild-1").map(({ repository, last_release_id }) => ({ repository, last_release_id })),
    [{ repository: "owner/repo", last_release_id: 123 }],
  );
  store.setChannel("guild-1", "channel-1");
  assert.equal(store.getChannel("guild-1"), "channel-1");
  assert.equal(store.removeSubscription("guild-1", "OWNER/REPO"), 1);
  store.close();
});

test("databases from the first version are upgraded with default settings", () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const Database = require("better-sqlite3");
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "releases-")), "old.db");
  const old = new Database(file);
  old.exec(`
    CREATE TABLE guild_settings (guild_id TEXT PRIMARY KEY, channel_id TEXT);
    CREATE TABLE subscriptions (
      guild_id TEXT NOT NULL, repository TEXT COLLATE NOCASE NOT NULL, last_release_id INTEGER,
      PRIMARY KEY (guild_id, repository)
    );
    INSERT INTO guild_settings VALUES ('g', 'c');
    INSERT INTO subscriptions VALUES ('g', 'owner/repo', 7);
  `);
  old.close();

  const store = createStore(openDatabase(file));
  const subscription = store.getSubscription("g", "OWNER/REPO");
  assert.equal(subscription.last_release_id, 7);
  assert.equal(subscription.watch, "releases");
  assert.equal(subscription.include_prereleases, true);
  assert.equal(subscription.channel_id, null);
  store.close();
});

test("subscription settings and check results can be updated", () => {
  const store = createStore(openDatabase(":memory:"));
  store.addSubscription("g", "owner/repo", null, { watch: "commits", branch: "dev", checkpoint: "abc" });
  assert.equal(store.updateSubscription("g", "owner/repo", "commits", {
    include_prereleases: false,
    ping_role_id: "role-1",
    channel_id: "chan-2",
    guild_id: "ignored",
  }), true);
  store.recordCheck(store.getSubscription("g", "owner/repo", "commits").id, "boom", 1000);
  const subscription = store.getSubscription("g", "owner/repo");
  assert.equal(subscription.watch, "commits");
  assert.equal(subscription.branch, "dev");
  assert.equal(subscription.checkpoint, "abc");
  assert.equal(subscription.include_prereleases, false);
  assert.equal(subscription.ping_role_id, "role-1");
  assert.equal(subscription.channel_id, "chan-2");
  assert.equal(subscription.guild_id, "g");
  assert.equal(subscription.last_error, "boom");
  assert.equal(subscription.last_checked_at, 1000);
  store.close();
});

test("a repository can have several watches, each with its own settings", () => {
  const store = createStore(openDatabase(":memory:"));
  assert.equal(store.addSubscription("g", "o/r", 5), true);
  assert.equal(store.addSubscription("g", "O/R", null, { watch: "deployments", environment: "production", channelId: "c2" }), true);
  assert.equal(store.addSubscription("g", "o/r", null, { watch: "commits", branch: "main" }), true);
  assert.equal(store.addSubscription("g", "o/r", 6), false); // releases already watched

  assert.deepEqual(store.listRepositorySubscriptions("g", "o/r").map((item) => item.watch), ["releases", "deployments", "commits"]);
  assert.equal(store.getSubscription("g", "o/r").watch, "releases");
  assert.equal(store.getSubscription("g", "o/r", "deployments").channel_id, "c2");

  store.updateSubscription("g", "o/r", "deployments", { ping_role_id: "role" });
  assert.equal(store.getSubscription("g", "o/r", "deployments").ping_role_id, "role");
  assert.equal(store.getSubscription("g", "o/r", "releases").ping_role_id, null);

  assert.equal(store.removeSubscription("g", "o/r", "commits"), 1);
  assert.equal(store.listRepositorySubscriptions("g", "o/r").length, 2);
  assert.equal(store.removeSubscription("g", "o/r"), 2);
  assert.deepEqual(store.listSubscriptions("g"), []);
  store.close();
});

test("databases with one watch per repository are upgraded, splitting releases + deployments", () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const Database = require("better-sqlite3");
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "releases-")), "v2.db");
  const old = new Database(file);
  old.exec(`
    CREATE TABLE guild_settings (guild_id TEXT PRIMARY KEY, channel_id TEXT);
    CREATE TABLE subscriptions (
      guild_id TEXT NOT NULL, repository TEXT COLLATE NOCASE NOT NULL, last_release_id INTEGER,
      watch TEXT NOT NULL DEFAULT 'releases', branch TEXT, environment TEXT, channel_id TEXT, ping_role_id TEXT,
      include_prereleases INTEGER NOT NULL DEFAULT 1, checkpoint TEXT, last_checked_at INTEGER, last_error TEXT,
      PRIMARY KEY (guild_id, repository)
    );
    INSERT INTO guild_settings VALUES ('g', 'c');
    INSERT INTO subscriptions (guild_id, repository, last_release_id, watch, environment, ping_role_id, checkpoint)
      VALUES ('g', 'o/site', 7, 'releases+deployments', 'production', 'role', '{"last":40,"pending":[]}');
    INSERT INTO subscriptions (guild_id, repository, watch, branch, checkpoint)
      VALUES ('g', 'o/code', 'commits', 'dev', 'abc');
  `);
  old.close();

  const store = createStore(openDatabase(file));
  const site = store.listRepositorySubscriptions("g", "o/site");
  assert.deepEqual(site.map((item) => [item.watch, item.last_release_id, item.environment, item.checkpoint, item.ping_role_id]), [
    ["releases", 7, null, null, "role"],
    ["deployments", null, "production", '{"last":40,"pending":[]}', "role"],
  ]);
  const code = store.getSubscription("g", "o/code", "commits");
  assert.equal(code.branch, "dev");
  assert.equal(code.checkpoint, "abc");
  assert.ok(Number.isInteger(code.id));
  store.close();

  // Opening again doesn't change anything.
  const again = createStore(openDatabase(file));
  assert.equal(again.listSubscriptions("g").length, 3);
  again.close();
});

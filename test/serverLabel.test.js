const test = require("node:test");
const assert = require("node:assert/strict");
const { ChannelType } = require("discord.js");
const { serverLabel } = require("../src/bot/serverLabel");
const { openDatabase, createStore } = require("../src/db");
const { createPoller } = require("../src/bot/poller");

test("server labels show the name and id, and can't fake log lines", () => {
  assert.equal(serverLabel("Automata Devs", "156"), "Automata Devs (156)");
  assert.equal(serverLabel(null, "156"), "156");
  assert.equal(serverLabel("Evil\nAnnounced fake thing", "1"), "Evil Announced fake thing (1)");
  assert.equal(serverLabel("\u202eReversed\u0007", "1"), "Reversed (1)");
  assert.equal(serverLabel("   ", "1"), "1");
});

test("poller logs use the server's name", async () => {
  const store = createStore(openDatabase(":memory:"));
  store.setChannel("156", "c");
  store.addSubscription("156", "o/r", 1, { watch: "releases" });
  const logs = [];
  const client = {
    guilds: { cache: new Map([["156", { name: "Automata Devs" }]]) },
    channels: { fetch: async () => ({ id: "c", type: ChannelType.GuildText, isTextBased: () => true, send: async () => ({}) }) },
  };
  const github = { getNewReleases: async () => [{ id: 2, tag_name: "v2", html_url: "https://github.com/o/r/releases/2" }] };
  const poller = createPoller({ client, store, github, canUsePrivateRepositories: () => true, logger: { info: (m) => logs.push(m), error: (m) => logs.push(m) } });
  await poller.poll();
  assert.ok(logs.includes('New release in server "Automata Devs (156)"'), logs.join("\n"));
});

test("log lines get a timestamp, and errors don't name the repository", () => {
  const { addTimestamps, timestamp } = require("../src/logging");
  const { hideRepository } = require("../src/bot/poller");
  assert.match(timestamp(new Date(2026, 11, 19, 14, 2, 9)), /^2026-12-19 14:02:09$/);
  const lines = [];
  const fake = { log: (...a) => lines.push(a.join(" ")), info: (...a) => lines.push(a.join(" ")), warn() {}, error() {} };
  addTimestamps(fake);
  addTimestamps(fake); // only once
  fake.info("New commit in server \"x\"");
  assert.match(lines[0], /^\[\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\] \[INFO\]  New commit in server "x"$/);
  assert.equal(hideRepository("Repository Me/Secret was not found or is not accessible.", "me/secret"), "the repository was not found or is not accessible.");
  assert.equal(hideRepository("Branch `dev` was not found in me/secret.", "me/secret"), "Branch `dev` was not found in the repository.");
});

test("LOG_LEVEL hides lower levels and tags each line", () => {
  const { addTimestamps } = require("../src/logging");
  const lines = [];
  const push = (...a) => lines.push(a.join(" "));
  const env = { LOG_LEVEL: "warn" };
  const fake = { log: push, info: push, warn: push, error: push, debug: push };
  addTimestamps(fake, env);
  fake.debug("d"); fake.info("i"); fake.warn("w"); fake.error("e");
  assert.deepEqual(lines.map((line) => line.slice(22)), ["[WARN]  w", "[ERROR] e"]);
  env.LOG_LEVEL = "debug";
  fake.debug("d");
  assert.equal(lines.at(-1).slice(22), "[DEBUG] d");
  env.LOG_LEVEL = "nonsense"; // falls back to info
  fake.debug("hidden"); fake.info("shown");
  assert.equal(lines.at(-1).slice(22), "[INFO]  shown");
});

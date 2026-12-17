const test = require("node:test");
const assert = require("node:assert/strict");
const { ChannelType } = require("discord.js");
const { serverLabel } = require("../src/serverLabel");
const { openDatabase, createStore } = require("../src/database");
const { createPoller } = require("../src/poller");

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
  assert.ok(logs.includes("Announced o/r v2 in server Automata Devs (156)."), logs.join("\n"));
});

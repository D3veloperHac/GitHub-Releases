const test = require("node:test");
const assert = require("node:assert/strict");
const { createBotListClient } = require("../src/bot/botList");
const { commands } = require("../src/bot/commands");

test("sends commands and server count to discordbotlist.com", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return { ok: true }; };
  const client = createBotListClient({ token: "t", botId: "123", fetchImpl, log: { info() {}, error() {} } });
  await client.postCommands(commands);
  await client.postStats(5);
  await client.postStats(5); // unchanged, not sent again
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, "https://discordbotlist.com/api/v1/bots/123/commands");
  assert.equal(calls[0].init.headers.Authorization, "Bot t");
  assert.deepEqual(JSON.parse(calls[0].init.body).map((c) => c.name), commands.map((c) => c.name));
  assert.deepEqual(JSON.parse(calls[1].init.body), { guilds: 5 });
});

test("does nothing without a token, and logs failures", async () => {
  const errors = [];
  let called = 0;
  const none = createBotListClient({ token: null, botId: "1", fetchImpl: async () => { called++; } });
  await none.postCommands(commands);
  assert.equal(called, 0);
  const failing = createBotListClient({
    token: "bad", botId: "1",
    fetchImpl: async () => ({ ok: false, status: 401, text: async () => "Unauthorized" }),
    log: { info() {}, error: (m) => errors.push(m) },
  });
  await failing.postCommands(commands);
  assert.match(errors[0], /HTTP 401: Unauthorized \(check DISCORDBOTLIST_TOKEN\)/);
});

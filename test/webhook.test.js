const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { ChannelType } = require("discord.js");
const { openDatabase, createStore } = require("../src/database");
const { createPoller } = require("../src/poller");
const { startWebServer, WEBHOOK_PATH } = require("../src/webServer");
const { watchesFor } = require("../src/webhook");

const quiet = { info() {}, warn() {}, error() {} };

function sign(secret, body) {
  return `sha256=${crypto.createHmac("sha256", secret).update(body).digest("hex")}`;
}

function release(id, tag) {
  return { id, tag_name: tag, html_url: `https://github.com/o/r/releases/${id}`, draft: false, prerelease: false };
}

test("only the events the bot watches wake a check", () => {
  assert.deepEqual(watchesFor("ping", {}), []);
  assert.deepEqual(watchesFor("release", { action: "published" }), ["releases"]);
  assert.deepEqual(watchesFor("release", { action: "edited" }), ["releases"]);
  assert.deepEqual(watchesFor("release", { action: "deleted" }), []);
  assert.deepEqual(watchesFor("create", { ref_type: "tag" }), ["tags"]);
  assert.deepEqual(watchesFor("create", { ref_type: "branch" }), []);
  assert.deepEqual(watchesFor("push", { ref: "refs/heads/main" }), ["commits"]);
  assert.deepEqual(watchesFor("push", { ref: "refs/tags/v1" }), []);
  assert.deepEqual(watchesFor("push", { ref: "refs/heads/main", deleted: true }), []);
  assert.deepEqual(watchesFor("issues", { action: "opened" }), ["issues"]);
  assert.deepEqual(watchesFor("issues", { action: "closed" }), []);
  assert.deepEqual(watchesFor("pull_request", { action: "closed", pull_request: { merged: true } }), ["pulls"]);
  assert.deepEqual(watchesFor("pull_request", { action: "closed", pull_request: { merged: false } }), []);
  assert.deepEqual(watchesFor("star", { action: "created" }), ["stars"]);
  assert.deepEqual(watchesFor("star", { action: "deleted" }), []);
  assert.deepEqual(watchesFor("deployment_status", { action: "created" }), ["deployments"]);
  assert.deepEqual(watchesFor("fork", {}), []);
});

test("the webhook rejects a bad signature and ignores events it doesn't use", async () => {
  const deliveries = [];
  const server = startWebServer({
    port: 0,
    log: quiet,
    githubWebhook: { secret: "a-long-random-secret", onDelivery: (delivery) => deliveries.push(delivery) },
  });
  await new Promise((resolve) => server.once("listening", resolve));
  const url = `http://127.0.0.1:${server.address().port}${WEBHOOK_PATH}`;
  const body = JSON.stringify({ repository: { full_name: "o/r" }, action: "published" });
  const send = (headers, payload = body) => fetch(url, { method: "POST", headers, body: payload });

  assert.equal((await send({ "X-Hub-Signature-256": "sha256=nope", "X-GitHub-Event": "release" })).status, 401);
  assert.equal((await send({ "X-Hub-Signature-256": sign("other-secret", body), "X-GitHub-Event": "release" })).status, 401);
  assert.equal((await send({ "X-Hub-Signature-256": sign("a-long-random-secret", "{"), "X-GitHub-Event": "release" }, "{")).status, 400);

  const ping = JSON.stringify({ zen: "design for failure" });
  assert.equal((await send({
    "X-Hub-Signature-256": sign("a-long-random-secret", ping),
    "X-GitHub-Event": "ping",
  }, ping)).status, 200);

  const ignored = JSON.stringify({ action: "closed", repository: { full_name: "o/r" } });
  assert.equal((await send({
    "X-Hub-Signature-256": sign("a-long-random-secret", ignored),
    "X-GitHub-Event": "issues",
  }, ignored)).status, 202);

  const accepted = await send({
    "X-Hub-Signature-256": sign("a-long-random-secret", body),
    "X-GitHub-Event": "release",
    "X-GitHub-Delivery": "deliv-1",
  });
  assert.equal(accepted.status, 202);
  assert.deepEqual(deliveries, [{ event: "release", repository: "o/r", watches: ["releases"], delivery: "deliv-1" }]);
  assert.equal((await fetch(url)).status, 405);
  server.close();
});

test("a webhook announces a new release once, including when the poll sees it too", async () => {
  const store = createStore(openDatabase(":memory:"));
  store.setChannel("g1", "c1");
  store.setChannel("g2", "c2");
  store.addSubscription("g1", "o/r", 1, { watch: "releases" });
  store.addSubscription("g2", "O/R", 1, { watch: "releases" });
  store.addSubscription("g1", "o/r", null, { watch: "commits", checkpoint: "a".repeat(40) });
  const sent = [];
  const github = {
    getNewReleases: async (_repository, last) => (last >= 2 ? [] : [release(2, "v2")]),
    getCommits: async () => [{ sha: "a".repeat(40), html_url: "https://github.com/o/r/commit/a", commit: { message: "m" } }],
  };
  const client = {
    channels: {
      fetch: async (id) => ({
        id,
        type: ChannelType.GuildText,
        isTextBased: () => true,
        send: async (message) => { sent.push(id); return { id: `m-${sent.length}`, channelId: id }; },
      }),
    },
  };
  const poller = createPoller({ client, store, github, canUsePrivateRepositories: () => true, logger: quiet, coalesceMs: 0 });

  await poller.notify("o/r", ["releases"]);
  assert.deepEqual(sent.sort(), ["c1", "c2"]); // commits watch is not woken
  assert.equal(store.getSubscription("g1", "o/r", "releases").last_release_id, 2);

  sent.length = 0;
  await Promise.all([poller.poll(), poller.notify("o/r", ["releases"])]);
  assert.equal(sent.length, 0);

  const again = poller.notify("o/r", ["releases"]);
  await poller.notify("o/r", ["releases"]);
  await again;
  assert.equal(poller.status().webhookDeliveries, 4);
  assert.equal(sent.length, 0);
});

test("checks pause before they use up GitHub's rate limit, and resume when it recovers", async () => {
  const warnings = [];
  const infos = [];
  let remaining = 10;
  let calls = 0;
  const store = createStore(openDatabase(":memory:"));
  store.setChannel("g", "c");
  store.addSubscription("g", "o/a", 1);
  store.addSubscription("g", "o/b", 1);
  const github = {
    rateLimit: () => ({ remaining, resetAt: Date.now() + 60_000, limit: 5000, updatedAt: Date.now() }),
    getNewReleases: async () => { calls += 1; return []; },
  };
  const poller = createPoller({
    client: { channels: { fetch: async () => ({ id: "c", isTextBased: () => true, send: async () => ({}) }) } },
    store,
    github,
    canUsePrivateRepositories: () => true,
    logger: { info: (message) => infos.push(message), warn: (message) => warnings.push(message), error() {} },
  });

  await poller.poll();
  assert.equal(calls, 0);
  assert.equal(store.getSubscription("g", "o/a").last_error, null);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /rate limit is nearly used up/);
  assert.equal(poller.status().deferred, 2);

  await poller.poll();
  assert.equal(warnings.length, 1); // still paused, not logged again

  remaining = 4000;
  await poller.poll();
  assert.equal(calls, 2);
  assert.match(infos.at(-1), /rate limit recovered/);
  assert.equal(poller.status().deferred, 0);
});

test("a paused watch is not checked, including after a webhook", async () => {
  const store = createStore(openDatabase(":memory:"));
  store.setChannel("g", "c");
  store.addSubscription("g", "o/r", 1, { watch: "releases" });
  store.updateSubscription("g", "o/r", "releases", { paused: true });
  let calls = 0;
  const sent = [];
  const github = { getNewReleases: async () => { calls += 1; return [release(2, "v2")]; } };
  const client = {
    channels: { fetch: async () => ({ id: "c", isTextBased: () => true, send: async () => { sent.push(1); return { id: "m" }; } }) },
  };
  const poller = createPoller({ client, store, github, canUsePrivateRepositories: () => true, logger: quiet, coalesceMs: 0 });

  await poller.poll();
  await poller.notify("o/r", ["releases"]);
  assert.equal(calls, 0);
  assert.equal(sent.length, 0);
  assert.equal(store.getSubscription("g", "o/r", "releases").last_release_id, 1);

  store.updateSubscription("g", "o/r", "releases", { paused: false });
  await poller.notify("o/r", ["releases"]);
  assert.equal(calls, 1);
  assert.equal(sent.length, 1);
  assert.equal(store.getSubscription("g", "o/r", "releases").last_release_id, 2);
});

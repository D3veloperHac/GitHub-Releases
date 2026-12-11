const test = require("node:test");
const assert = require("node:assert/strict");
const { openDatabase, createStore } = require("../src/database");

test("repositories can be added before a channel is configured and duplicates are ignored", () => {
  const db = openDatabase(":memory:");
  const store = createStore(db);

  assert.equal(store.addSubscription("guild-1", "owner/repo", 123), true);
  assert.equal(store.addSubscription("guild-1", "OWNER/REPO", 456), false);
  assert.equal(store.getChannel("guild-1"), null);
  assert.deepEqual(store.listSubscriptions("guild-1"), [
    { repository: "owner/repo", last_release_id: 123 },
  ]);
  store.setChannel("guild-1", "channel-1");
  assert.equal(store.getChannel("guild-1"), "channel-1");
  assert.equal(store.removeSubscription("guild-1", "OWNER/REPO"), true);
  store.close();
});

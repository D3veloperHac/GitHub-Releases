const test = require("node:test");
const assert = require("node:assert/strict");
const { startVoteServer, VOTE_PATH } = require("../src/voteServer");

test("vote webhook checks the secret and passes on the voter", async () => {
  const votes = [];
  const server = startVoteServer({ secret: "s3cret", port: 0, onVote: (v) => votes.push(v), log: { info() {}, error() {} } });
  await new Promise((resolve) => server.once("listening", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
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
  server.close();
});

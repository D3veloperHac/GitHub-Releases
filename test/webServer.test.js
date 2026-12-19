const test = require("node:test");
const assert = require("node:assert/strict");
const { startWebServer, VOTE_PATH } = require("../src/webServer");

const quiet = { info() {}, error() {} };

async function start(options) {
  const server = startWebServer({ port: 0, log: quiet, ...options });
  await new Promise((resolve) => server.once("listening", resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

test("vote webhook checks the secret and passes on the voter", async () => {
  const votes = [];
  const { server, url } = await start({ voteSecret: "s3cret", onVote: (v) => votes.push(v) });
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
  assert.equal((await fetch(url + "/admin")).status, 404); // no dashboard without a password
  assert.equal((await fetch(url + "/")).status, 404); // no public page unless turned on
  server.close();
});

test("the web server sends each path to the right place", async () => {
  const { server, url } = await start({
    dashboard: { handle: (request, response) => { response.writeHead(303, { Location: "/admin/login" }); response.end(); } },
  });
  assert.equal((await fetch(url + "/admin", { redirect: "manual" })).status, 303); // the dashboard handles /admin
  assert.equal((await fetch(url + "/admin/servers", { redirect: "manual" })).status, 303);
  assert.equal((await fetch(url + "/administrator")).status, 404);
  assert.equal((await fetch(url + "/")).status, 404, "no public site unless it's on");
  assert.equal((await fetch(url + "/assets/site.css")).status, 200, "the stylesheet is always there, for the GitHub setup page");
  assert.equal((await fetch(url + VOTE_PATH, { method: "POST" })).status, 404); // votes off without a secret
  server.close();
});

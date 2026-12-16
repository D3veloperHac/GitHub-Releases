const http = require("node:http");
const crypto = require("node:crypto");

const VOTE_PATH = "/votes/discordbotlist";
const MAX_BODY_BYTES = 10_000;

function sameSecret(given, expected) {
  const a = crypto.createHash("sha256").update(String(given ?? "")).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

/**
 * Receives discordbotlist.com vote webhooks (POST /votes/discordbotlist) and
 * calls onVote with the voter. Requests without the webhook secret are refused.
 */
function startVoteServer({ secret, port, onVote, log = console }) {
  const server = http.createServer((request, response) => {
    const finish = (status, text = "") => {
      response.writeHead(status, { "Content-Type": "text/plain" });
      response.end(text);
    };
    if (request.url?.split("?")[0] !== VOTE_PATH) return finish(404, "Not found");
    if (request.method !== "POST") return finish(405, "Use POST");
    if (!sameSecret(request.headers.authorization, secret)) return finish(401, "Wrong secret");

    let size = 0;
    const chunks = [];
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        finish(413, "Too large");
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => {
      if (response.writableEnded) return;
      let vote;
      try {
        vote = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        return finish(400, "Invalid JSON");
      }
      if (typeof vote?.id !== "string" || !/^\d{15,22}$/.test(vote.id)) {
        return finish(400, "Missing voter id");
      }
      finish(200, "OK");
      Promise.resolve(onVote({ id: vote.id, username: typeof vote.username === "string" ? vote.username : null }))
        .catch((error) => log.error(`Couldn't handle a vote: ${error.message}`));
    });
  });
  server.on("error", (error) => log.error(`Vote webhook server error: ${error.message}`));
  server.listen(port, () => log.info(`Listening for discordbotlist.com votes on port ${server.address().port} at ${VOTE_PATH}.`));
  return server;
}

module.exports = { startVoteServer, VOTE_PATH };

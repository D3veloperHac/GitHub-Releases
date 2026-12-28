const crypto = require("node:crypto");

const WEBHOOK_PATH = "/github/webhook";
const MAX_BODY_BYTES = 2_000_000;

/** GitHub's X-Hub-Signature-256. Different lengths never match. */
function verifySignature(secret, raw, header) {
  const given = Buffer.from(String(header ?? ""));
  const expected = Buffer.from(`sha256=${crypto.createHmac("sha256", secret).update(raw).digest("hex")}`);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

function repositoryName(payload) {
  const name = payload?.repository?.full_name;
  return typeof name === "string" && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(name) ? name : null;
}

/**
 * Which watches a GitHub event should wake. Anything else is ignored, so a
 * delivery never announces an event the bot doesn't watch (comments, closes,
 * deleted stars).
 */
function watchesFor(event, payload) {
  if (event === "release") {
    return ["published", "released", "prereleased", "edited", "created"].includes(payload?.action) ? ["releases"] : [];
  }
  if (event === "deployment" || event === "deployment_status") {
    return ["deployments"];
  }
  if (event === "create") {
    return payload?.ref_type === "tag" ? ["tags"] : [];
  }
  if (event === "push") {
    if (payload?.deleted || String(payload?.ref ?? "").startsWith("refs/tags/")) return [];
    return ["commits"];
  }
  if (event === "issues") {
    return payload?.action === "opened" ? ["issues"] : [];
  }
  if (event === "pull_request") {
    return payload?.action === "closed" && payload?.pull_request?.merged ? ["pulls"] : [];
  }
  if (event === "star") {
    return payload?.action === "created" ? ["stars"] : [];
  }
  return [];
}

/**
 * POST /github/webhook. A valid signature and a known event wake the matching
 * watches; the body itself is not stored. Unknown events still get 202, so
 * GitHub doesn't disable the webhook for an event the bot doesn't use.
 */
function handleGitHubWebhook(request, response, { secret, onDelivery, log = console }) {
  const done = (status, text) => {
    if (response.writableEnded) return;
    response.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
    response.end(text);
  };
  if (request.method !== "POST") return done(405, "Use POST");

  let size = 0;
  let rejected = false;
  const chunks = [];
  request.on("data", (chunk) => {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      rejected = true;
      done(413, "Too large");
      request.destroy();
    } else {
      chunks.push(chunk);
    }
  });
  request.on("end", () => {
    if (rejected || response.writableEnded) return;
    const raw = Buffer.concat(chunks);
    if (!verifySignature(secret, raw, request.headers["x-hub-signature-256"])) {
      return done(401, "Bad signature");
    }
    let payload;
    try {
      payload = JSON.parse(raw.toString("utf8"));
    } catch {
      return done(400, "Invalid JSON");
    }
    const event = String(request.headers["x-github-event"] ?? "");
    if (event === "ping") return done(200, "pong");
    const repository = repositoryName(payload);
    const watches = watchesFor(event, payload);
    if (!repository || watches.length === 0) return done(202, "Ignored");
    Promise.resolve(onDelivery({
      event,
      repository,
      watches,
      delivery: typeof request.headers["x-github-delivery"] === "string" ? request.headers["x-github-delivery"] : null,
    })).then(() => done(202, "Accepted"), (error) => {
      log.error?.(`GitHub webhook failed: ${error.message}`);
      done(500, "Couldn't handle the event");
    });
  });
  request.on("error", () => done(400, "Bad request"));
}

module.exports = { WEBHOOK_PATH, verifySignature, watchesFor, repositoryName, handleGitHubWebhook };

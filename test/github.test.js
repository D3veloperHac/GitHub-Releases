const test = require("node:test");
const assert = require("node:assert/strict");
const { createGitHubClient } = require("../src/github/client");

test("release polling returns new releases in publication order from the checkpoint", async () => {
  const originalFetch = global.fetch;
  const requests = [];
  global.fetch = async (url) => {
    requests.push(new URL(url));
    return {
      ok: true,
      json: async () => [
        { id: 30, tag_name: "v3" },
        { id: 20, tag_name: "v2" },
        { id: 10, tag_name: "v1" },
      ],
    };
  };

  try {
    const github = createGitHubClient(null);
    const releases = await github.getNewReleases("owner/repo", 10);
    assert.deepEqual(releases.map((release) => release.id), [20, 30]);
    assert.equal(requests[0].searchParams.get("per_page"), "100");
  } finally {
    global.fetch = originalFetch;
  }
});

test("rate limits and bad tokens get clear error messages", async () => {
  const originalFetch = global.fetch;
  const respond = (status, headers, body) => async () => ({
    ok: false,
    status,
    headers: new Headers(headers),
    json: async () => body,
  });
  try {
    global.fetch = respond(403, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1767323040" }, { message: "API rate limit exceeded" });
    await assert.rejects(createGitHubClient(null).getTags("o/r"), /rate limit reached \(403\)\. It resets at 03:04 UTC\. No GITHUB_TOKEN is set/);
    await assert.rejects(createGitHubClient("t").getTags("o/r"), (error) => !/No GITHUB_TOKEN/.test(error.message));

    global.fetch = respond(429, { "retry-after": "120" }, {});
    await assert.rejects(createGitHubClient("t").getTags("o/r"), /Try again in 2 min\./);

    global.fetch = respond(401, {}, {});
    await assert.rejects(createGitHubClient("t").getTags("o/r"), /rejected the GITHUB_TOKEN/);

    global.fetch = respond(403, { "x-ratelimit-remaining": "4999" }, { message: "Resource not accessible by personal access token" });
    await assert.rejects(createGitHubClient("t").getTags("o/r"), /refused access \(403\): Resource not accessible by personal access token\. If this is a private repository/);

    global.fetch = respond(403, { "x-ratelimit-remaining": "4999" }, {
      message: "The 'Org' organization forbids access via a fine-grained personal access tokens if the token's lifetime is greater than 366 days.",
    });
    await assert.rejects(createGitHubClient("t").getTags("o/r"), (error) =>
      /refused access \(403\): The 'Org' organization forbids .* 366 days\.$/.test(error.message));
  } finally {
    global.fetch = originalFetch;
  }
});

test("when an organization's rules refuse the token, public repositories are fetched without it", async () => {
  const originalFetch = global.fetch;
  const originalWarn = console.warn;
  const warnings = [];
  const authHeaders = [];
  const policy = "The 'Org' organization forbids access via a fine-grained personal access tokens if the token's lifetime is greater than 366 days.";
  const response = (status, body, headers = {}) => {
    const make = () => ({
      ok: status < 400,
      status,
      headers: new Headers(headers),
      json: async () => body,
      clone: make,
    });
    return make();
  };
  console.warn = (message) => warnings.push(message);
  try {
    global.fetch = async (_url, { headers }) => {
      authHeaders.push(headers.Authorization ?? null);
      return headers.Authorization
        ? response(403, { message: policy }, { "x-ratelimit-remaining": "4990" })
        : response(200, [{ name: "v1" }]);
    };
    const github = createGitHubClient("token");
    assert.deepEqual(await github.getTags("Org/repo"), [{ name: "v1" }]);
    assert.deepEqual(await github.getTags("Org/other"), [{ name: "v1" }]);
    assert.deepEqual(authHeaders, ["Bearer token", null, "Bearer token", null]);
    assert.equal(warnings.length, 1); // warned once per organization
    assert.match(warnings[0], /checked without the token/);

    // A private repository fails without the token too: the original reason is reported.
    global.fetch = async (_url, { headers }) => (headers.Authorization
      ? response(403, { message: policy }, { "x-ratelimit-remaining": "4990" })
      : response(404, { message: "Not Found" }));
    await assert.rejects(createGitHubClient("token").getTags("Org/private"), /organization forbids/);

    // A rate limit is not retried.
    authHeaders.length = 0;
    global.fetch = async (_url, { headers }) => {
      authHeaders.push(headers.Authorization ?? null);
      return response(403, { message: "API rate limit exceeded for organization" }, { "x-ratelimit-remaining": "0" });
    };
    await assert.rejects(createGitHubClient("token").getTags("Org/repo"), /rate limit reached/);
    assert.deepEqual(authHeaders, ["Bearer token"]);
  } finally {
    global.fetch = originalFetch;
    console.warn = originalWarn;
  }
});

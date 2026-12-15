const test = require("node:test");
const assert = require("node:assert/strict");
const { createGitHubClient } = require("../src/github");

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

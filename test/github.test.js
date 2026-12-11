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

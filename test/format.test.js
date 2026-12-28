const test = require("node:test");
const assert = require("node:assert/strict");
const { IS_COMPONENTS_V2, MAX_TEXT_LENGTH, createReleaseMessage, messageText } = require("../src/bot/format");
const { formatRepositoryPages, normalizeRepository } = require("../src/bot/commands");
const { createPoller } = require("../src/bot/poller");

function container(message) {
  return message.components.find((component) => component.type === 17);
}

test("release message uses a Components V2 container with heading, notes, and link", () => {
  const message = createReleaseMessage("octocat/hello-world", {
    tag_name: "v2.1.0",
    body: "Bug fixes and improvements.",
    published_at: "2026-01-02T03:04:05Z",
    html_url: "https://github.com/octocat/hello-world/releases/tag/v2.1.0",
  });

  assert.equal(message.flags, IS_COMPONENTS_V2);
  assert.equal(message.content, undefined);
  assert.equal(message.embeds, undefined);
  const box = container(message);
  assert.equal(box.accent_color, 0x2da44e);
  assert.deepEqual(box.components.map((component) => component.type), [10, 14, 10, 1]);
  assert.equal(box.components[0].content, [
    "-# octocat/hello-world",
    "## [octocat/hello-world v2.1.0](https://github.com/octocat/hello-world/releases/tag/v2.1.0)",
    "-# New release · published <t:1767323045:R>",
  ].join("\n"));
  assert.equal(box.components[2].content, "Bug fixes and improvements.");
});

test("release message supplies fallback notes, marks pre-releases, and stays under Discord's text limit", () => {
  const long = createReleaseMessage("owner/repo", {
    tag_name: "v1",
    body: "x".repeat(5000),
    prerelease: true,
    html_url: "https://github.com/owner/repo/releases/tag/v1",
  });
  assert.equal(container(long).components[2].content.length, 3000);
  assert.ok(messageText(long).length <= MAX_TEXT_LENGTH);
  assert.match(messageText(long), /-# Pre-release/);
  assert.equal(container(long).accent_color, 0xd29922);

  assert.equal(container(createReleaseMessage("owner/repo", {
    tag_name: "v1",
    html_url: "https://github.com/owner/repo/releases/tag/v1",
  })).components[2].content, "No release notes were provided.");
});

test("repository names are validated and surrounding whitespace is removed", () => {
  assert.equal(normalizeRepository(" octocat/hello-world "), "octocat/hello-world");
  assert.throws(() => normalizeRepository("https://github.com/octocat/hello-world"));
  assert.throws(() => normalizeRepository("../private"));
});

test("repository listing is split into Discord-safe pages without dropping entries", () => {
  const repositories = Array.from({ length: 100 }, (_, index) => `owner/repository-${index}`);
  const pages = formatRepositoryPages(repositories);

  assert.ok(pages.length > 1);
  assert.ok(pages.every((page) => page.length <= 1800));
  assert.deepEqual(
    pages.join("\n").match(/owner\/repository-\d+/g),
    repositories,
  );
});

test("polling advances checkpoints after successful sends and does not repeat releases", async () => {
  const sent = [];
  let checkpoint = 10;
  const client = {
    channels: {
      fetch: async () => ({
        isTextBased: () => true,
        send: async (message) => sent.push(message),
      }),
    },
  };
  const store = {
    getChannel: () => "channel-1",
    listAllSubscriptions: () => [{
      id: 1,
      guild_id: "guild-1",
      repository: "owner/repo",
      last_release_id: checkpoint,
    }],
    updateSubscriptionById: (_id, changes) => {
      checkpoint = changes.last_release_id;
    },
  };
  const releases = [
    { id: 11, tag_name: "v1.1", html_url: "https://github.com/owner/repo/releases/11" },
    { id: 12, tag_name: "v1.2", html_url: "https://github.com/owner/repo/releases/12" },
  ];
  const github = {
    getNewReleases: async (_repository, lastReleaseId) =>
      releases.filter((release) => release.id > lastReleaseId),
  };
  const poller = createPoller({ canUsePrivateRepositories: () => true, client, store, github, logger: { info() {}, error() {} } });

  await poller.poll();
  await poller.poll();

  assert.equal(sent.length, 2);
  assert.equal(checkpoint, 12);
  assert.deepEqual(sent.map((message) => message.allowedMentions), [{ parse: [] }, { parse: [] }]);
});

test("deployment announcements list the changes since the previous deployment", async () => {
  const { getDeploymentChanges } = require("../src/bot/poller");
  const { createDeploymentMessage, messageText } = require("../src/bot/format");
  const commit = (sha, message) => ({ sha, html_url: `https://github.com/o/r/commit/${sha}`, commit: { message }, author: { login: "dev" } });
  const deployments = [
    { id: 3, sha: "c".repeat(40), environment: "github-pages" },
    { id: 2, sha: "b".repeat(40), environment: "preview" },
    { id: 1, sha: "a".repeat(40), environment: "github-pages" },
  ];
  const calls = [];
  const github = {
    compareCommits: async (repo, base, head) => {
      calls.push([base, head]);
      return { commits: [commit("1".repeat(40), "Old change\n\ndetails"), commit("2".repeat(40), "Newest change")], total_commits: 2, html_url: "https://github.com/o/r/compare/x" };
    },
  };
  const changes = await getDeploymentChanges(github, "o/r", deployments[0], deployments);
  assert.deepEqual(calls, [["a".repeat(40), "c".repeat(40)]]); // same environment only
  const text = messageText(createDeploymentMessage("o/r", deployments[0], { state: "success", environment_url: "https://site" }, { changes }));
  assert.match(text, /\*\*2 changes\*\*\n\[`2222222`\].* Newest change — dev\n\[`1111111`\].* Old change — dev/);
  assert.doesNotMatch(text, /details/);

  assert.equal(await getDeploymentChanges(github, "o/r", deployments[2], deployments), null); // first deployment
  const failing = { compareCommits: async () => { throw new Error("404"); } };
  assert.equal(await getDeploymentChanges(failing, "o/r", deployments[0], deployments, { info() {} }), null);
});

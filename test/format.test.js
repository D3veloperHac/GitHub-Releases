const test = require("node:test");
const assert = require("node:assert/strict");
const { createReleaseEmbed } = require("../src/format");
const { formatRepositoryPages, normalizeRepository } = require("../src/commands");
const { createPoller } = require("../src/poller");

test("release embed includes repository, version, date, notes, and direct URL", () => {
  const embed = createReleaseEmbed("octocat/hello-world", {
    tag_name: "v2.1.0",
    body: "Bug fixes and improvements.",
    published_at: "2026-01-02T03:04:05Z",
    html_url: "https://github.com/octocat/hello-world/releases/tag/v2.1.0",
  });

  assert.equal(embed.title, "octocat/hello-world v2.1.0");
  assert.equal(embed.url, "https://github.com/octocat/hello-world/releases/tag/v2.1.0");
  assert.equal(embed.description, "Bug fixes and improvements.");
  assert.deepEqual(embed.fields.map(({ name }) => name), ["Repository", "Version", "Published"]);
  assert.equal(embed.fields[1].value, "v2.1.0");
  assert.match(embed.fields[2].value, /^<t:\d+:F>$/);
});

test("release embed supplies fallback notes and bounds long content", () => {
  const embed = createReleaseEmbed("owner/repo", {
    tag_name: "v1",
    body: "x".repeat(5000),
    html_url: "https://github.com/owner/repo/releases/tag/v1",
  });

  assert.equal(embed.description.length, 4096);
  assert.equal(createReleaseEmbed("owner/repo", {
    tag_name: "v1",
    html_url: "https://github.com/owner/repo/releases/tag/v1",
  }).description, "No release notes were provided.");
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
      guild_id: "guild-1",
      repository: "owner/repo",
      last_release_id: checkpoint,
    }],
    updateLastRelease: (_guildId, _repository, releaseId) => {
      checkpoint = releaseId;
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
  const poller = createPoller({ client, store, github, logger: { info() {}, error() {} } });

  await poller.poll();
  await poller.poll();

  assert.equal(sent.length, 2);
  assert.equal(checkpoint, 12);
  assert.deepEqual(sent.map((message) => message.allowedMentions), [{ parse: [] }, { parse: [] }]);
});

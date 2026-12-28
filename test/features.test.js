const test = require("node:test");
const assert = require("node:assert/strict");
const { ChannelType } = require("discord.js");
const { openDatabase, createStore } = require("../src/db");
const { createPoller } = require("../src/bot/poller");
const { createReleaseMessage, createTagMessage, createCommitsMessage, messageText } = require("../src/bot/format");

/** Every button in a message, wherever it is nested. */
function buttonsOf(message) {
  const found = [];
  const walk = (components) => {
    for (const component of components ?? []) {
      if (component.type === 2) {
        found.push(component);
      }
      walk(component.components);
    }
  };
  walk(message.components);
  return found;
}

/** Action rows inside the message's container. */
function rowsOf(message) {
  return message.components.find((component) => component.type === 17).components.filter((component) => component.type === 1);
}

/** The linked heading of an announcement: [title](url). */
function headingOf(message) {
  const match = messageText(message).match(/^## \[(.+)\]\((.+)\)$/m);
  return match ? { title: match[1], url: match[2] } : null;
}
const { commands, createCommandHandler, normalizeBranch } = require("../src/bot/commands");

const quiet = { info() {}, error() {} };

function fakeChannel(type = ChannelType.GuildText) {
  const channel = {
    id: "chan-1",
    type,
    sent: [],
    crossposted: 0,
    isTextBased: () => true,
    async send(message) {
      channel.sent.push(message);
      return { crosspost: async () => { channel.crossposted += 1; } };
    },
  };
  return channel;
}

function setup({ channel = fakeChannel(), github = {} } = {}) {
  const store = createStore(openDatabase(":memory:"));
  store.setChannel("g", "chan-1");
  const client = { channels: { fetch: async () => channel } };
  const poller = createPoller({ canUsePrivateRepositories: () => true, client, store, github, logger: quiet });
  return { store, poller, channel };
}

test("all slash commands build valid Discord payloads", () => {
  const names = commands.map((command) => command.toJSON().name);
  assert.deepEqual(names, ["repo", "channel", "announce", "status", "latest", "github", "help"]);
});

test("pre-releases and drafts are skipped when disabled, but the checkpoint still advances", async () => {
  const releases = [
    { id: 2, tag_name: "v2-beta", prerelease: true, html_url: "https://github.com/o/r/releases/2" },
    { id: 3, tag_name: "v2-draft", draft: true, html_url: "https://github.com/o/r/releases/3" },
    { id: 4, tag_name: "v2", html_url: "https://github.com/o/r/releases/4" },
  ];
  const { store, poller, channel } = setup({
    github: { getNewReleases: async (_repo, last) => releases.filter((release) => release.id > (last ?? 0)) },
  });
  store.addSubscription("g", "o/r", 1, { includePrereleases: false });

  await poller.poll();
  await poller.poll();

  assert.deepEqual(channel.sent.map((message) => headingOf(message).title), ["o/r v2"]);
  assert.equal(store.getSubscription("g", "o/r").last_release_id, 4);
  assert.equal(store.getSubscription("g", "o/r").last_error, null);
  assert.ok(store.getSubscription("g", "o/r").last_checked_at > 0);
});

test("role pings mention only the chosen role", () => {
  const message = createReleaseMessage("o/r", { tag_name: "v1", html_url: "https://github.com/o/r/releases/1", body: "@everyone" }, { pingRoleId: "123" });
  assert.deepEqual(message.components[0], { type: 10, content: "<@&123>" });
  assert.equal(message.components[1].type, 17);
  assert.deepEqual(message.allowedMentions, { parse: [], roles: ["123"] });
  assert.deepEqual(createReleaseMessage("o/r", { tag_name: "v1" }).allowedMentions, { parse: [] });
});

test("release messages get a GitHub button and download buttons for assets", () => {
  const assets = Array.from({ length: 12 }, (_, index) => ({
    name: `file-${index}.zip`,
    browser_download_url: `https://github.com/o/r/releases/download/v1/file-${index}.zip`,
  }));
  const message = createReleaseMessage("o/r", { tag_name: "v1", html_url: "https://github.com/o/r/releases/tag/v1", assets });
  const buttons = buttonsOf(message);
  assert.equal(rowsOf(message).length, 2);
  assert.ok(rowsOf(message).every((row) => row.components.length <= 5));
  assert.equal(buttons[0].label, "View on GitHub");
  assert.equal(buttons.length, 10);
  assert.ok(buttons.every((button) => button.style === 5 && button.url.startsWith("https://")));
  assert.match(messageText(message), /12 files, first 9 below/);
});

test("announcement channels publish each post", async () => {
  const channel = fakeChannel(ChannelType.GuildAnnouncement);
  const { store, poller } = setup({
    channel,
    github: { getNewReleases: async () => [{ id: 5, tag_name: "v5", html_url: "https://github.com/o/r/releases/5" }] },
  });
  store.addSubscription("g", "o/r", 4);
  await poller.poll();
  assert.equal(channel.sent.length, 1);
  assert.equal(channel.crossposted, 1);
});

test("a repository's own channel overrides the server channel", async () => {
  const fetched = [];
  const store = createStore(openDatabase(":memory:"));
  store.setChannel("g", "server-chan");
  store.addSubscription("g", "o/r", 4, { channelId: "repo-chan" });
  const channel = fakeChannel();
  const poller = createPoller({ canUsePrivateRepositories: () => true,
    client: { channels: { fetch: async (id) => { fetched.push(id); return channel; } } },
    store,
    github: { getNewReleases: async () => [{ id: 5, tag_name: "v5" }] },
    logger: quiet,
  });
  await poller.poll();
  assert.deepEqual(fetched, ["repo-chan"]);
});

test("new tags are announced once, oldest first", async () => {
  let tags = [{ name: "v1", commit: { sha: "a".repeat(40) } }];
  const { store, poller, channel } = setup({ github: { getTags: async () => tags } });
  store.addSubscription("g", "o/r", null, { watch: "tags", checkpoint: JSON.stringify(["v1"]) });

  await poller.poll();
  assert.equal(channel.sent.length, 0);

  tags = [{ name: "v3" }, { name: "v2" }, ...tags];
  await poller.poll();
  await poller.poll();
  assert.deepEqual(channel.sent.map((message) => headingOf(message).title), ["o/r v2", "o/r v3"]);
  assert.equal(buttonsOf(channel.sent[0])[1].url, "https://github.com/o/r/archive/refs/tags/v2.zip");
});

test("new commits are summarised in one message with a compare link", async () => {
  const commit = (sha, message) => ({
    sha: sha.repeat(40),
    html_url: `https://github.com/o/r/commit/${sha.repeat(40)}`,
    commit: { message, author: { name: "Ada" } },
  });
  let commits = [commit("a", "first")];
  const { store, poller, channel } = setup({ github: { getCommits: async (_repo, branch) => { assert.equal(branch, "dev"); return commits; } } });
  store.addSubscription("g", "o/r", null, { watch: "commits", branch: "dev", checkpoint: "a".repeat(40) });

  await poller.poll();
  assert.equal(channel.sent.length, 0);

  commits = [commit("c", "third\n\nbody"), commit("b", "second"), ...commits];
  await poller.poll();
  await poller.poll();
  assert.equal(channel.sent.length, 1);
  const heading = headingOf(channel.sent[0]);
  assert.equal(heading.title, "2 new commits on dev");
  assert.match(messageText(channel.sent[0]), /^-# o\/r$/m);
  assert.match(messageText(channel.sent[0]), /third — Ada/);
  assert.doesNotMatch(messageText(channel.sent[0]), /body/);
  assert.equal(heading.url, `https://github.com/o/r/compare/${"a".repeat(40)}...${"c".repeat(40)}`);
  assert.equal(store.getSubscription("g", "o/r").checkpoint, "c".repeat(40));
});

test("errors are recorded for /status", async () => {
  const { store, poller } = setup({ github: { getNewReleases: async () => { throw new Error("rate limited"); } } });
  store.addSubscription("g", "o/r", 1);
  await poller.poll();
  assert.equal(store.getSubscription("g", "o/r").last_error, "rate limited");
  assert.ok(poller.status().lastPollFinishedAt > 0);
});

test("tag and commit message builders handle edge cases", () => {
  const tag = createTagMessage("o/r", { name: "release/1.0" });
  assert.match(headingOf(tag).url, /tree\/release%2F1\.0$/);
  const many = Array.from({ length: 15 }, (_, index) => ({ sha: String(index).padStart(40, "0"), html_url: `https://github.com/o/r/commit/${index}`, commit: { message: `m${index}` } }));
  const summary = createCommitsMessage("o/r", null, many, { incomplete: true });
  assert.equal(headingOf(summary).title, "15+ new commits on default branch");
  assert.match(messageText(summary), /…and 5\+ more/);
  assert.equal(buttonsOf(summary).length, 1);
});

test("branch names are validated", () => {
  assert.equal(normalizeBranch(" main "), "main");
  assert.equal(normalizeBranch("feature/x"), "feature/x");
  assert.equal(normalizeBranch(""), null);
  assert.throws(() => normalizeBranch("bad name"));
  assert.throws(() => normalizeBranch("a..b"));
});

function fakeInteraction({ commandName, subcommand = null, options = {}, autocomplete = null, menu = ["releases"] }) {
  const replies = [];
  const menus = [];
  return {
    id: "i1",
    user: { id: "u1" },
    menus,
    commandName,
    guildId: "g",
    replies,
    deferred: false,
    replied: false,
    client: { user: { id: "bot" }, channels: { fetch: async () => fakeChannel() } },
    appPermissions: { has: () => false },
    memberPermissions: { has: () => true },
    inGuild: () => true,
    isAutocomplete: () => autocomplete !== null,
    options: {
      getSubcommand: () => subcommand,
      getString: (name) => options[name] ?? null,
      getBoolean: (name) => options[name] ?? null,
      getChannel: (name) => options[name] ?? null,
      getRole: (name) => options[name] ?? null,
      getFocused: () => autocomplete,
    },
    async respond(choices) { replies.push(choices); },
    async reply(message) {
      this.replied = true;
      replies.push(message.content);
      if (message.components) menus.push(message.components);
      return {
        resource: {
          message: {
            async awaitMessageComponent({ filter }) {
              if (!menu) throw new Error("time");
              const selection = { customId: message.components[0].components[0].custom_id, user: { id: "u1" }, values: menu };
              assert.ok(filter(selection));
              return { ...selection, async update(update) { replies.push(update.content); } };
            },
          },
        },
      };
    },
    async followUp(message) { replies.push(message.content); },
    async deferReply() { this.deferred = true; },
    async editReply(message) { replies.push(typeof message === "string" ? message : message.content); },
  };
}

test("commands add, configure, autocomplete and report status", async () => {
  const store = createStore(openDatabase(":memory:"));
  store.setChannel("g", "chan-1");
  const github = {
    getCommits: async () => [{ sha: "f".repeat(40) }],
    getTags: async () => [{ name: "v1" }],
    getLatestRelease: async () => ({ id: 9 }),
  };
  const handle = createCommandHandler({ canUsePrivateRepositories: () => true, store, github, pollIntervalSeconds: 300 });
  const role = { id: "role-1", name: "Updates", mentionable: false, managed: false };

  let interaction = fakeInteraction({
    commandName: "repo",
    subcommand: "add",
    options: { repository: "o/r", watch: "commits", branch: "main", ping_role: role },
  });
  await handle(interaction);
  assert.match(interaction.replies[0], /Now watching \*\*o\/r\*\* \(commits on `main` · pings <@&role-1>\)/);
  assert.match(interaction.replies[0], /isn't mentionable/);
  assert.equal(store.getSubscription("g", "o/r").checkpoint, "f".repeat(40));

  interaction = fakeInteraction({ commandName: "repo", subcommand: "add", options: { repository: "o/x", branch: "main" } });
  await handle(interaction);
  assert.match(interaction.replies.at(-1), /only applies when watching \*\*Commits\*\*/);
  assert.equal(store.getSubscription("g", "o/x"), null);

  interaction = fakeInteraction({ commandName: "repo", subcommand: "add", options: { repository: "o/x", ping_role: { id: "g" } } });
  await handle(interaction);
  assert.match(interaction.replies[0], /@everyone/);

  // A second watch on the same repository.
  interaction = fakeInteraction({ commandName: "repo", subcommand: "add", options: { repository: "o/r", watch: "tags" } });
  await handle(interaction);
  assert.match(interaction.replies[0], /Now watching \*\*o\/r\*\* \(tags\)\.\n.*\nIt also has: commits\./);
  assert.equal(store.getSubscription("g", "o/r", "tags").checkpoint, JSON.stringify(["v1"]));

  // With several watches, settings needs `watch` to change one.
  interaction = fakeInteraction({ commandName: "repo", subcommand: "settings", options: { repository: "o/r", reset: "ping_role" } });
  await handle(interaction);
  assert.match(interaction.replies[0], /has several watches\. Choose one with the `watch` option/);

  interaction = fakeInteraction({ commandName: "repo", subcommand: "settings", options: { repository: "o/r", watch: "commits", reset: "ping_role", branch: "dev" } });
  await handle(interaction);
  const updated = store.getSubscription("g", "o/r", "commits");
  assert.equal(updated.branch, "dev");
  assert.equal(updated.ping_role_id, null);
  assert.match(interaction.replies[0], /new starting point/);

  interaction = fakeInteraction({ commandName: "repo", subcommand: "settings", options: { repository: "o/r", watch: "tags", prereleases: false } });
  await handle(interaction);
  assert.match(interaction.replies[0], /`prereleases` only applies to a \*\*releases\*\* watch/);

  interaction = fakeInteraction({ commandName: "repo", subcommand: "settings", options: { repository: "o/r" } });
  await handle(interaction);
  assert.equal(interaction.replies[0], "**o/r**:\n• tags\n• commits on `dev`");

  interaction = fakeInteraction({ commandName: "announce", autocomplete: { name: "repository", value: "O/" } });
  await handle(interaction);
  assert.deepEqual(interaction.replies[0], [{ name: "o/r", value: "o/r" }]);

  store.recordCheck(store.getSubscription("g", "o/r", "tags").id, "GitHub API rate limit or permission error (403).", Date.now());
  interaction = fakeInteraction({ commandName: "status" });
  await handle(interaction);
  assert.match(interaction.replies[0], /every 5 min/);
  assert.match(interaction.replies[0], /not set \(lower rate limit/);
  assert.match(interaction.replies[0], /`o\/r` \(tags\): ⚠️ GitHub API rate limit/);

  interaction = fakeInteraction({ commandName: "repo", subcommand: "list" });
  await handle(interaction);
  assert.match(interaction.replies[0], /Watching 1 repository:\n• `o\/r`\n  ◦ tags\n  ◦ commits on `dev`/);

  interaction = fakeInteraction({ commandName: "repo", subcommand: "remove", options: { repository: "o/r", watch: "tags" } });
  await handle(interaction);
  assert.equal(interaction.replies[0], "Stopped watching **tags** for **o/r**. Still watching: commits.");
  interaction = fakeInteraction({ commandName: "repo", subcommand: "remove", options: { repository: "o/r" } });
  await handle(interaction);
  assert.equal(interaction.replies[0], "Stopped watching **o/r**.");
});

test("/repo pause stops posting without deleting the watch, and /repo resume turns it back on", async () => {
  const store = createStore(openDatabase(":memory:"));
  store.setChannel("g", "chan-1");
  store.addSubscription("g", "o/r", 1, { watch: "releases" });
  store.addSubscription("g", "o/r", null, { watch: "commits", checkpoint: "abc" });
  const handle = createCommandHandler({ canUsePrivateRepositories: () => true, store, github: {}, pollIntervalSeconds: 300 });

  let interaction = fakeInteraction({ commandName: "repo", subcommand: "pause", options: { repository: "o/r", watch: "commits" } });
  await handle(interaction);
  assert.match(interaction.replies[0], /Paused \*\*commits\*\* for \*\*o\/r\*\*/);
  assert.equal(store.getSubscription("g", "o/r", "commits").paused, true);
  assert.equal(store.getSubscription("g", "o/r", "releases").paused, false);

  interaction = fakeInteraction({ commandName: "repo", subcommand: "pause", options: { repository: "o/r" } });
  await handle(interaction);
  assert.match(interaction.replies[0], /Paused \*\*releases\*\*/);
  assert.equal(store.getSubscription("g", "o/r", "releases").paused, true);

  interaction = fakeInteraction({ commandName: "repo", subcommand: "list" });
  await handle(interaction);
  assert.match(interaction.replies[0], /paused/);

  interaction = fakeInteraction({ commandName: "status" });
  await handle(interaction);
  assert.match(interaction.replies[0], /paused/);

  interaction = fakeInteraction({ commandName: "repo", subcommand: "resume", options: { repository: "o/r" } });
  await handle(interaction);
  assert.match(interaction.replies[0], /Resumed \*\*releases, commits\*\*/);
  assert.equal(store.getSubscription("g", "o/r", "commits").paused, false);
  assert.equal(store.getSubscription("g", "o/r", "commits").checkpoint, "abc");
});

test("/announce latest skips pre-releases unless asked", async () => {
  const store = createStore(openDatabase(":memory:"));
  store.setChannel("g", "chan-1");
  const calls = [];
  const github = { getLatestRelease: async (_repo, options) => { calls.push(options); return { id: 1, tag_name: "v1" }; } };
  const handle = createCommandHandler({ canUsePrivateRepositories: () => true, store, github });
  await handle(fakeInteraction({ commandName: "announce", options: { repository: "o/r" } }));
  await handle(fakeInteraction({ commandName: "announce", options: { repository: "o/r", prereleases: true } }));
  assert.deepEqual(calls, [{ includePrereleases: false }, { includePrereleases: true }]);
});

test("download buttons show the file size, installers first and checksums last", () => {
  const asset = (name, size) => ({ name, size, browser_download_url: `https://github.com/o/r/releases/download/v1/${name}` });
  const message = createReleaseMessage("o/r", {
    tag_name: "v1",
    html_url: "https://github.com/o/r/releases/tag/v1",
    assets: [
      asset("checksums.txt", 300),
      asset("notes.pdf", 2048),
      asset("keykeep-0.7.3.1.apk", 12_884_901),
      asset("keykeep-setup.exe", 40 * 1024 * 1024),
      asset(`${"x".repeat(90)}.tar.gz`, 5),
    ],
  });
  const buttons = buttonsOf(message);
  assert.deepEqual(buttons.map((button) => button.label.split(" · ")[0].slice(-7)), [
    " GitHub", "3.1.apk", "tup.exe", ".tar.gz", "tes.pdf", "ums.txt",
  ]);
  assert.ok(buttons.every((button) => button.emoji === undefined));
  assert.equal(buttons[1].label, "keykeep-0.7.3.1.apk · 12.3 MB");
  assert.equal(buttons[2].label, "keykeep-setup.exe · 40 MB");
  assert.equal(buttons[5].label, "checksums.txt · 300 B");
  assert.ok(buttons[3].label.length <= 80);
  assert.match(buttons[3].label, /…\.tar\.gz · 5 B$/);
  assert.ok(buttons.every((button) => !button.label.includes("⬇")));
});

test("/help uses the new layout with clickable commands and invite buttons", async () => {
  const { buildHelpMessage, inviteUrl } = require("../src/bot/commands");
  const ids = { help: "1".repeat(19), repo: "2".repeat(19), channel: "3".repeat(19), announce: "4".repeat(19), status: "5".repeat(19) };

  const message = buildHelpMessage(ids, { clientId: "999", supportServerUrl: "https://discord.gg/abc123" });
  assert.equal(message.flags, (1 << 15) | (1 << 6)); // Components V2 + ephemeral
  assert.match(messageText(message), /<\/repo settings:2{19}>\n-# Channel, ping/);
  assert.match(messageText(message), /<\/status:5{19}>/);
  assert.match(messageText(message), /<\/channel show:3{19}>/);
  const buttons = buttonsOf(message);
  assert.deepEqual(buttons.map((button) => button.label), ["Add to your server", "Join support server"]);
  assert.equal(buttons[0].url, inviteUrl("999"));
  const invite = new URL(buttons[0].url);
  assert.equal(invite.searchParams.get("client_id"), "999");
  assert.equal(invite.searchParams.get("scope"), "bot applications.commands");
  assert.equal(invite.searchParams.get("permissions"), String(1024 + 2048 + 16384 + 131072 + 34359738368 + 274877906944));
  assert.equal(buttons[1].url, "https://discord.gg/abc123");

  assert.deepEqual(buttonsOf(buildHelpMessage(ids, { clientId: "999" })).map((button) => button.label), ["Add to your server"]);
  assert.match(messageText(buildHelpMessage({})), /^\/help$/m);

  const replies = [];
  const handle = createCommandHandler({ canUsePrivateRepositories: () => true,
    store: createStore(openDatabase(":memory:")),
    github: {},
    getCommandIds: () => ids,
    clientId: "999",
  });
  await handle({
    commandName: "help",
    inGuild: () => false,
    isAutocomplete: () => false,
    reply: async (reply) => replies.push(reply),
  });
  assert.equal(replies[0].flags & (1 << 6), 1 << 6);
  assert.match(messageText(replies[0]), /<\/help:1{19}>/);
});

test("a repository watched by several servers is checked on GitHub only once per check", async () => {
  const calls = [];
  const github = {
    getNewReleases: async (repository, last) => { calls.push(["releases", repository, last]); return [{ id: 2, tag_name: "v2" }]; },
    getCommits: async (repository, branch) => { calls.push(["commits", repository, branch]); return [{ sha: "b".repeat(40), html_url: "https://github.com/o/c/commit/b", commit: { message: "m" } }]; },
  };
  const store = createStore(openDatabase(":memory:"));
  const sentTo = [];
  for (const guildId of ["g1", "g2", "g3"]) {
    store.setChannel(guildId, `chan-${guildId}`);
    store.addSubscription(guildId, "o/r", 1);
    store.addSubscription(guildId, "o/c", null, { watch: "commits", branch: "main", checkpoint: "a".repeat(40) });
  }
  const client = {
    channels: {
      fetch: async (id) => ({ id, isTextBased: () => true, send: async () => { sentTo.push(id); return {}; } }),
    },
  };
  const poller = createPoller({ canUsePrivateRepositories: () => true, client, store, github, logger: quiet });

  await poller.poll();
  assert.deepEqual(calls.map((call) => call.join(" ")).sort(), ["commits o/c main", "releases o/r 1"]);
  assert.equal(sentTo.length, 6); // every server still gets both announcements

  await poller.poll(); // the next check asks GitHub again
  assert.equal(calls.length, 4);
});

test("removing a server deletes its settings and repositories only", () => {
  const store = createStore(openDatabase(":memory:"));
  store.setChannel("g1", "c1");
  store.addSubscription("g1", "o/a", 1);
  store.addSubscription("g1", "o/b", 1);
  store.addSubscription("g2", "o/a", 1);
  assert.deepEqual(store.listGuildIds().sort(), ["g1", "g2"]);

  assert.equal(store.removeGuild("g1"), 2);
  assert.equal(store.getChannel("g1"), null);
  assert.deepEqual(store.listSubscriptions("g1"), []);
  assert.deepEqual(store.listGuildIds(), ["g2"]);
  assert.equal(store.listSubscriptions("g2").length, 1);
  assert.equal(store.removeGuild("missing"), 0);
});

test("the same error is logged once, and recovery is logged", async () => {
  const errors = [];
  const infos = [];
  let fail = true;
  const store = createStore(openDatabase(":memory:"));
  store.setChannel("g", "chan-1");
  store.addSubscription("g", "o/r", 1);
  const poller = createPoller({ canUsePrivateRepositories: () => true,
    client: { channels: { fetch: async () => fakeChannel() } },
    store,
    github: { getNewReleases: async () => { if (fail) throw new Error("refused"); return []; } },
    logger: { error: (message) => errors.push(message), info: (message) => infos.push(message) },
  });

  await poller.poll();
  await poller.poll();
  await poller.poll();
  assert.equal(errors.length, 1);
  assert.match(errors[0], /Couldn't check a releases watch in server "g": refused/);
  assert.equal(store.getSubscription("g", "o/r").last_error, "refused"); // /status still sees it

  fail = false;
  await poller.poll();
  await poller.poll();
  assert.deepEqual(infos, ['A releases watch in server "g" is working again.']);
  assert.equal(store.getSubscription("g", "o/r").last_error, null);
});

test("successful deployments are announced once; failed, replaced and running ones are handled", async () => {
  let deployments = [{ id: 10, environment: "production", sha: "a".repeat(40), ref: "main" }];
  const statuses = {};
  const requested = [];
  const github = {
    getDeployments: async (repository, environment) => { requested.push(environment); return deployments; },
    getDeploymentStatuses: async (_repository, id) => statuses[id] ?? [],
  };
  const { store, poller, channel } = setup({ github });
  store.addSubscription("g", "o/site", null, {
    watch: "deployments",
    environment: "production",
    checkpoint: JSON.stringify({ last: 10, pending: [] }),
  });

  await poller.poll();
  assert.equal(channel.sent.length, 0);
  assert.equal(requested[0], "production");

  // 11 succeeds, 12 fails, 13 is still running.
  deployments = [
    { id: 13, environment: "production", sha: "d".repeat(40), ref: "main" },
    { id: 12, environment: "production", sha: "c".repeat(40), ref: "main" },
    { id: 11, environment: "production", sha: "b".repeat(40), ref: "main", creator: { login: "ada" }, created_at: "2026-12-01T00:00:00Z" },
    ...deployments,
  ];
  statuses[11] = [{ state: "success", environment_url: "https://example.com", log_url: "https://github.com/o/site/actions/runs/1", description: "Deployed!" }];
  statuses[12] = [{ state: "failure" }];
  statuses[13] = [{ state: "in_progress" }];
  await poller.poll();
  assert.equal(channel.sent.length, 1);
  const text = messageText(channel.sent[0]);
  assert.match(text, /^## \[Deployed to production\]\(https:\/\/example\.com\)$/m);
  assert.match(text, /from `main` `bbbbbbb` · by ada/);
  assert.match(text, /Deployed!/);
  assert.deepEqual(buttonsOf(channel.sent[0]).map((button) => [button.label, button.url]), [
    ["Visit site", "https://example.com"],
    ["View deployment", "https://github.com/o/site/actions/runs/1"],
  ]);
  assert.deepEqual(JSON.parse(store.getSubscription("g", "o/site").checkpoint), {
    last: 13,
    pending: [{ id: 13, since: JSON.parse(store.getSubscription("g", "o/site").checkpoint).pending[0].since }],
  });

  // 13 finishes on a later check and is announced then; nothing is repeated.
  statuses[13] = [{ state: "success", environment_url: "https://example.com" }];
  await poller.poll();
  await poller.poll();
  assert.equal(channel.sent.length, 2);
  assert.match(messageText(channel.sent[1]), /from `main` `ddddddd`/);
  assert.deepEqual(JSON.parse(store.getSubscription("g", "o/site").checkpoint).pending, []);
});

test("a repository can watch releases and deployments at the same time", async () => {
  const store = createStore(openDatabase(":memory:"));
  store.setChannel("g", "chan-1");
  const github = {
    getLatestRelease: async () => ({ id: 5 }),
    getDeployments: async () => [{ id: 40, environment: "github-pages" }],
    getTags: async () => [{ name: "v5" }],
  };
  const handle = createCommandHandler({ canUsePrivateRepositories: () => true, store, github });

  let interaction = fakeInteraction({ commandName: "repo", subcommand: "add", options: { repository: "o/r" } });
  await handle(interaction);
  interaction = fakeInteraction({
    commandName: "repo",
    subcommand: "add",
    options: { repository: "o/r", watch: "deployments", environment: "github-pages" },
  });
  await handle(interaction);
  assert.match(interaction.replies[0], /Now watching \*\*o\/r\*\* \(deployments to `github-pages`\)\.\n.*\nIt also has: releases\./);
  assert.equal(store.getSubscription("g", "o/r", "releases").last_release_id, 5);
  assert.deepEqual(JSON.parse(store.getSubscription("g", "o/r", "deployments").checkpoint), { last: 40, pending: [] });

  interaction = fakeInteraction({ commandName: "repo", subcommand: "add", options: { repository: "o/r", watch: "deployments" } });
  await handle(interaction);
  assert.match(interaction.replies[0], /already has a \*\*deployments\*\* watch/);

  interaction = fakeInteraction({ commandName: "repo", subcommand: "add", options: { repository: "o/x", environment: "production" } });
  await handle(interaction);
  assert.match(interaction.replies.at(-1), /`environment` only applies when watching \*\*Deployments\*\*/);

  interaction = fakeInteraction({ commandName: "repo", subcommand: "add", options: { repository: "o/r", watch: "tags" } });
  await handle(interaction);
  assert.match(interaction.replies[0], /each version is announced twice/);
  store.removeSubscription("g", "o/r", "tags");

  // Both watches are checked and announced.
  const channel = fakeChannel();
  const poller = createPoller({ canUsePrivateRepositories: () => true,
    client: { channels: { fetch: async () => channel } },
    store,
    logger: quiet,
    github: {
      getNewReleases: async (_repo, last) => [{ id: 6, tag_name: "v6", html_url: "https://github.com/o/r/releases/6" }].filter((release) => release.id > last),
      getDeployments: async () => [{ id: 41, environment: "github-pages" }, { id: 40, environment: "github-pages" }],
      getDeploymentStatuses: async () => [{ state: "success", environment_url: "https://o.github.io/r" }],
    },
  });
  await poller.poll();
  await poller.poll();
  assert.deepEqual(
    channel.sent.map((message) => messageText(message).match(/^## \[(.+?)\]/m)[1]).sort(),
    ["Deployed to github-pages", "o/r v6"],
  );
});

test("/repo add can add several watches from the menu", async () => {
  const store = createStore(openDatabase(":memory:"));
  store.setChannel("g", "c");
  store.addSubscription("g", "o/r", 1, { watch: "tags", checkpoint: "[]" });
  const github = {
    getLatestRelease: async () => ({ id: 7 }),
    getCommits: async () => [{ sha: "a".repeat(40) }],
    getDeployments: async () => [],
    getTags: async () => [],
  };
  const handle = createCommandHandler({ canUsePrivateRepositories: () => true, store, github });
  for (const watch of ["issues", "pulls", "stars"]) {
    store.addSubscription("g", "o/r", null, { watch, checkpoint: "0" });
  }

  let interaction = fakeInteraction({
    commandName: "repo", subcommand: "add",
    options: { repository: "o/r", branch: "dev" },
    menu: ["commits", "releases", "deployments"],
  });
  await handle(interaction);
  const options = interaction.menus[0][0].components[0].options.map((option) => option.value);
  assert.deepEqual(options, ["releases", "deployments", "commits"]); // the others already exist
  assert.match(interaction.replies[0], /Already watching: tags/);
  const result = interaction.replies.at(-1);
  assert.match(result, /\(releases\)/);
  assert.match(result, /\(deployments\)/);
  assert.match(result, /\(commits on `dev`\)/);
  assert.equal(store.getSubscription("g", "o/r", "commits").branch, "dev");
  assert.equal(store.getSubscription("g", "o/r", "releases").branch, null);
  assert.equal(store.getSubscription("g", "o/r", "releases").last_release_id, 7);

  interaction = fakeInteraction({ commandName: "repo", subcommand: "add", options: { repository: "o/r" } });
  await handle(interaction);
  assert.match(interaction.replies[0], /already has every kind of watch/);

  interaction = fakeInteraction({ commandName: "repo", subcommand: "add", options: { repository: "o/y" }, menu: null });
  await handle(interaction);
  assert.match(interaction.replies.at(-1), /Nothing was chosen in time/);
  assert.equal(store.getSubscription("g", "o/y"), null);
});

test("/announce can post each kind of watch", async () => {
  const store = createStore(openDatabase(":memory:"));
  store.setChannel("g", "c");
  store.addSubscription("g", "o/r", 1, { watch: "deployments", environment: "prod", channelId: "d" });
  const seenEnvironments = [];
  const github = {
    getTags: async () => [{ name: "v2" }, { name: "v1" }],
    getCommits: async () => [{ sha: "b".repeat(40), commit: { message: "Fix", author: { name: "a" } }, html_url: "https://github.com/o/r/commit/b" }],
    getDeployments: async (repo, environment) => {
      seenEnvironments.push(environment);
      return [{ id: 2, environment: "prod" }, { id: 1, environment: "prod" }];
    },
    getDeploymentStatuses: async (repo, id) => [{ state: id === 2 ? "failure" : "success", environment_url: "https://x.dev" }],
  };
  const handle = createCommandHandler({ canUsePrivateRepositories: () => true, store, github });

  let interaction = fakeInteraction({ commandName: "announce", options: { repository: "o/r", watch: "tags", version: "v1" } });
  await handle(interaction);
  assert.match(interaction.replies.at(-1), /Announced \*\*o\/r\*\* tag \*\*v1\*\* in <#c>/);

  interaction = fakeInteraction({ commandName: "announce", options: { repository: "o/r", watch: "commits" } });
  await handle(interaction);
  assert.match(interaction.replies.at(-1), /latest commit `bbbbbbb`/);

  interaction = fakeInteraction({ commandName: "announce", options: { repository: "o/r", watch: "deployments" } });
  await handle(interaction);
  assert.match(interaction.replies.at(-1), /deployment to \*\*prod\*\* in <#d>/);
  assert.deepEqual(seenEnvironments, ["prod"]);

  interaction = fakeInteraction({ commandName: "announce", options: { repository: "o/r", watch: "commits", version: "v1" } });
  await handle(interaction);
  assert.match(interaction.replies[0], /only applies to \*\*Releases\*\* and \*\*Tags\*\*/);
});

test("/repo settings changes filters, digest, template and DMs; /latest works for anyone", async () => {
  const store = createStore(openDatabase(":memory:"));
  store.setChannel("g", "chan-1");
  store.addSubscription("g", "o/r", 1);
  store.addSubscription("g", "o/r", null, { watch: "commits", checkpoint: "a" });
  const github = {
    getRepository: async () => ({ private: true }),
    getLatestRelease: async () => ({ id: 9, tag_name: "v9", html_url: "https://github.com/o/r/releases/9", assets: [] }),
  };
  const handle = createCommandHandler({ canUsePrivateRepositories: (guildId) => guildId === "trusted", store, github });

  let interaction = fakeInteraction({ commandName: "repo", subcommand: "settings", options: {
    repository: "o/r", watch: "releases", filter: "v*", files_only: true, threads: true, color: "#5865F2", notes: "short", title: "{name} is out", dm: true,
  } });
  await handle(interaction);
  let subscription = store.getSubscription("g", "o/r", "releases");
  assert.equal(subscription.filter, "v*");
  assert.equal(subscription.files_only, true);
  assert.equal(subscription.threads, true);
  assert.equal(subscription.color, 0x5865f2);
  assert.equal(subscription.notes, "short");
  assert.equal(subscription.title, "{name} is out");
  assert.equal(subscription.dm, true);
  assert.equal(subscription.added_by, "u1");

  interaction = fakeInteraction({ commandName: "repo", subcommand: "settings", options: { repository: "o/r", watch: "releases", digest: "daily" } });
  await handle(interaction);
  assert.match(interaction.replies[0], /only applies to/);

  interaction = fakeInteraction({ commandName: "repo", subcommand: "settings", options: { repository: "o/r", watch: "commits", digest: "weekly", skip_bots: true } });
  await handle(interaction);
  subscription = store.getSubscription("g", "o/r", "commits");
  assert.equal(subscription.digest, "weekly");
  assert.equal(subscription.skip_bots, true);

  interaction = fakeInteraction({ commandName: "repo", subcommand: "settings", options: { repository: "o/r", watch: "releases", reset: "color" } });
  await handle(interaction);
  assert.equal(store.getSubscription("g", "o/r", "releases").color, null);

  // /latest needs no Manage Server, and still hides private repositories.
  interaction = fakeInteraction({ commandName: "latest", options: { repository: "o/r" } });
  interaction.memberPermissions = { has: () => false };
  await handle(interaction);
  assert.match(interaction.replies.at(-1), /not found or is not accessible/);
  github.getRepository = async () => ({ private: false });
  interaction = fakeInteraction({ commandName: "latest", options: { repository: "o/r" } });
  interaction.user = { id: "u2" };
  interaction.memberPermissions = { has: () => false };
  const edits = [];
  interaction.editReply = async (message) => { edits.push(message); };
  await handle(interaction);
  assert.match(messageText(edits[0]), /o\/r v9/);
});

test("/github connect reply is updated once GitHub finishes", async () => {
  const store = createStore(openDatabase(":memory:"));
  const githubApp = { installUrl: () => "https://github.com/apps/x/installations/new?state=s" };
  const handle = createCommandHandler({ store, github: {}, githubApp });
  const interaction = fakeInteraction({ commandName: "github", subcommand: "connect" });
  await handle(interaction);
  assert.match(interaction.replies[0], /Install the GitHub app/);
  assert.equal(await handle.notifyGitHubConnect("g", "someone-else", { ok: true, message: "x" }), false);
  assert.equal(await handle.notifyGitHubConnect("g", "u1", { ok: true, message: "Connected **me**." }), true);
  assert.match(interaction.replies.at(-1), /✅ Connected \*\*me\*\*/);
});

test("/broadcast is only for the bot owner; /channel updates saves the server's choice", async () => {
  const store = createStore(openDatabase(":memory:"));
  const handle = createCommandHandler({ store, github: {}, isBotOwner: (id) => id === "owner", broadcaster: {} });
  const interaction = fakeInteraction({ commandName: "broadcast", options: { send_to: "dm" } });
  interaction.showModal = async () => { throw new Error("must not open"); };
  await handle(interaction);
  assert.match(interaction.replies[0], /Only the bot's owner/);

  const updates = fakeInteraction({ commandName: "channel", subcommand: "updates", options: { send_to: "off" } });
  await handle(updates);
  assert.equal(store.getUpdatesSetting("g"), "off");
  assert.match(updates.replies[0], /turned off/);
});

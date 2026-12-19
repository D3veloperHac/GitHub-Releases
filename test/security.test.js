const test = require("node:test");
const assert = require("node:assert/strict");
const { ChannelType, PermissionFlagsBits } = require("discord.js");
const { openDatabase, createStore } = require("../src/database");
const { commands, createCommandHandler, buildWelcomeMessage } = require("../src/commands");
const { createPoller } = require("../src/poller");
const { sendWelcome, pickWelcomeChannel } = require("../src/welcome");
const { startWebServer } = require("../src/webServer");
const { messageText } = require("../src/format");

const quiet = { info() {}, error() {}, warn() {} };
const perms = (...flags) => ({ has: (wanted) => [wanted].flat().every((flag) => flags.includes(flag)) });
const ALL = Object.values(PermissionFlagsBits);

function interaction({ commandName = "repo", subcommand = "add", options = {}, member = ALL, autocomplete = null }) {
  const replies = [];
  return {
    id: "i", user: { id: "u" }, commandName, guildId: "g", replies,
    member: { id: "u" },
    client: { user: { id: "bot" }, channels: { fetch: async () => null } },
    appPermissions: perms(...ALL),
    memberPermissions: perms(...member),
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
    async reply(message) { replies.push(message.content); return { resource: { message: { awaitMessageComponent: async () => { throw new Error("time"); } } } }; },
    async deferReply() {},
    async editReply(message) { replies.push(typeof message === "string" ? message : message.content); },
  };
}

test("servers that aren't trusted can't use private repositories through the bot's token", async () => {
  const store = createStore(openDatabase(":memory:"));
  store.setChannel("g", "c");
  const github = {
    getRepository: async (repo) => ({ private: repo === "me/secret" }),
    getLatestRelease: async () => ({ id: 1, tag_name: "v1" }),
  };
  const handle = createCommandHandler({ store, github });

  let i = interaction({ options: { repository: "me/secret", watch: "releases" } });
  await handle(i);
  assert.match(i.replies.at(-1), /was not found or is not accessible/); // same as a missing repository
  assert.equal(store.getSubscription("g", "me/secret"), null);

  i = interaction({ commandName: "announce", options: { repository: "me/secret" } });
  await handle(i);
  assert.match(i.replies.at(-1), /was not found or is not accessible/);

  i = interaction({ options: { repository: "me/public", watch: "releases" } });
  await handle(i);
  assert.match(i.replies.at(-1), /Now watching/);

  const trusted = createCommandHandler({ store, github, canUsePrivateRepositories: (id) => id === "g" });
  i = interaction({ options: { repository: "me/secret", watch: "releases" } });
  await trusted(i);
  assert.match(i.replies.at(-1), /Now watching/);
});

test("the poller stops announcing a repository that turned private in untrusted servers", async () => {
  const store = createStore(openDatabase(":memory:"));
  store.setChannel("g", "c");
  store.addSubscription("g", "me/repo", 1, { watch: "releases" });
  let isPrivate = true;
  let lookups = 0;
  const sent = [];
  const github = {
    getRepository: async () => { lookups++; return { private: isPrivate }; },
    getNewReleases: async () => [{ id: 2, tag_name: "v2", html_url: "https://github.com/me/repo/releases/2" }],
  };
  const client = { channels: { fetch: async () => ({ id: "c", type: ChannelType.GuildText, isTextBased: () => true, send: async (m) => sent.push(m) }) } };
  const poller = createPoller({ client, store, github, logger: quiet });
  await poller.poll();
  await poller.poll();
  assert.equal(sent.length, 0);
  assert.equal(lookups, 1); // cached between checks
  assert.match(store.getSubscription("g", "me/repo").last_error, /not found or is not accessible/);
});

test("people can't use the bot to do what they aren't allowed to do themselves", async () => {
  const store = createStore(openDatabase(":memory:"));
  const github = { getRepository: async () => ({ private: false }), getLatestRelease: async () => ({ id: 1 }) };
  const handle = createCommandHandler({ store, github });
  const managerOnly = ALL.filter((flag) => flag !== PermissionFlagsBits.MentionEveryone);

  const hiddenRole = { id: "r", name: "Staff", mentionable: false, managed: false };
  let i = interaction({ options: { repository: "o/r", watch: "releases", ping_role: hiddenRole }, member: managerOnly });
  await handle(i);
  assert.match(i.replies.at(-1), /isn't mentionable, and you don't have/);

  const lockedChannel = {
    id: "locked", type: ChannelType.GuildText,
    permissionsFor: (who) => (who.id === "bot" ? perms(...ALL) : perms()),
  };
  i = interaction({ options: { repository: "o/r", watch: "releases", channel: lockedChannel } });
  await handle(i);
  assert.match(i.replies.at(-1), /You need to be able to view and send messages in <#locked>/);
  i = interaction({ commandName: "channel", subcommand: "set", options: { channel: lockedChannel } });
  await handle(i);
  assert.match(i.replies.at(-1), /You need to be able to view and send messages/);
  assert.equal(store.getChannel("g"), null);

  store.addSubscription("g", "o/secret-name", 1, { watch: "releases" });
  i = interaction({ autocomplete: { name: "repository", value: "" }, member: [] });
  await handle(i);
  assert.deepEqual(i.replies[0], []); // members without Manage Server don't see watched repositories
});

test("setup commands are hidden from members and only work in servers", () => {
  for (const command of commands.map((c) => c.toJSON())) {
    if (command.name === "help") continue;
    assert.deepEqual(command.contexts, [0], command.name);
    if (command.name === "latest") continue; // Anyone may look up a release.
    assert.equal(command.default_member_permissions, String(PermissionFlagsBits.ManageGuild), command.name);
    assert.deepEqual(command.contexts, [0], command.name);
  }
});

function fakeGuild({ systemChannelOk = true, joinedAgoMs = 1000 } = {}) {
  const me = { id: "bot" };
  const everyone = { id: "everyone" };
  const makeChannel = (id, rawPosition, { botCan = true, publicView = true } = {}) => ({
    id, rawPosition, type: ChannelType.GuildText, sent: [],
    permissionsFor: (who) => (who === me ? (botCan ? perms(...ALL) : perms()) : publicView ? perms(PermissionFlagsBits.ViewChannel) : perms()),
    async send(message) { this.sent.push(message); },
  });
  const system = makeChannel("system", 5, { botCan: systemChannelOk });
  const staff = makeChannel("staff", 0, { publicView: false });
  const general = makeChannel("general", 1);
  const dms = [];
  return {
    id: "g", joinedTimestamp: Date.now() - joinedAgoMs, members: { me }, roles: { everyone },
    systemChannel: system, channels: { cache: new Map([["system", system], ["staff", staff], ["general", general]]) },
    fetchOwner: async () => ({ send: async (m) => dms.push(m) }), dms, system, general, staff,
  };
}

test("welcome goes to the system channel, else a public channel, else the owner's DMs", async () => {
  const message = buildWelcomeMessage({ "repo": "1".repeat(19) }, { supportServerUrl: "https://discord.gg/x" });
  assert.match(messageText(message), /Thanks for adding GitHub Releases/);
  assert.match(messageText(message), /<\/repo add:1{19}>/);

  let guild = fakeGuild();
  assert.equal(await sendWelcome(guild, message, { log: quiet }), "channel");
  assert.equal(guild.system.sent.length, 1);
  assert.deepEqual(guild.system.sent[0].allowedMentions, { parse: [] });

  guild = fakeGuild({ systemChannelOk: false });
  assert.equal(pickWelcomeChannel(guild).id, "general"); // never the private staff channel
  guild.general.permissionsFor = () => perms();
  assert.equal(await sendWelcome(guild, message, { log: quiet }), "dm");
  assert.equal(guild.dms.length, 1);

  guild = fakeGuild({ joinedAgoMs: 60 * 60 * 1000 }); // seen again after an outage
  assert.equal(await sendWelcome(guild, message, { log: quiet }), null);
  assert.equal(guild.system.sent.length, 0);
});

test("dashboard locks out repeated wrong passwords", async () => {
  const server = startWebServer({ port: 0, dashboardPassword: "correct-horse-battery", getDashboardData: () => ({ watches: [] }), log: quiet });
  await new Promise((resolve) => server.once("listening", resolve));
  const url = `http://127.0.0.1:${server.address().port}/admin`;
  const login = (password) => fetch(url, { headers: { Authorization: `Basic ${Buffer.from(`x:${password}`).toString("base64")}` } });
  for (let n = 0; n < 10; n++) assert.equal((await login("wrong")).status, 401);
  const locked = await login("correct-horse-battery");
  assert.equal(locked.status, 429);
  assert.equal(locked.headers.get("x-content-type-options"), "nosniff");
  server.close();
});

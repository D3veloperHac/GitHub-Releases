const {
  ChannelType,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} = require("discord.js");
const {
  createCommitsMessage,
  createDeploymentMessage,
  createReleaseMessage,
  createTagMessage,
  createIssueMessage,
  createPullMessage,
  createStarMessage,
  linkButton,
  separator,
  text,
  v2Message,
} = require("./format");
const { createBaseline, getDeploymentChanges, sendAnnouncement, starMilestone } = require("./poller");
const { WATCH_TYPES } = require("../db");
const { buildBroadcastMessage, normalizeBroadcast } = require("./broadcast");

const WATCH_CHOICES = [
  { name: "Releases", value: "releases" },
  { name: "Tags", value: "tags" },
  { name: "Commits", value: "commits" },
  { name: "Deployments (website updates)", value: "deployments" },
  { name: "Issues (new)", value: "issues" },
  { name: "Pull requests (merged)", value: "pulls" },
  { name: "Star milestones (sent by DM)", value: "stars" },
];

const WATCH_LABELS = Object.fromEntries(WATCH_CHOICES.map((choice) => [choice.value, choice.name]));
const WATCH_DESCRIPTIONS = {
  releases: "New GitHub releases, with download buttons",
  deployments: "Successful deployments, like a website update",
  tags: "New git tags",
  commits: "New commits on a branch",
  issues: "Newly opened issues",
  pulls: "Pull requests when they're merged",
  stars: "Star milestones like 100 or 1,000, sent to you by DM",
};

// Which settings apply to which watches.
const SETTING_WATCHES = {
  filter: ["releases", "tags", "issues", "pulls"],
  skip_bots: ["commits", "issues", "pulls"],
  files_only: ["releases"],
  digest: ["commits", "tags", "issues", "pulls"],
  notes: ["releases", "issues", "pulls"],
  title: ["releases"],
};

function parseColor(input) {
  const value = input?.trim().replace(/^#/, "");
  if (!/^[0-9a-f]{6}$/i.test(value ?? "")) {
    throw new Error("`color` must be a hex colour such as `#5865F2`.");
  }
  return Number.parseInt(value, 16);
}

/** Problem with options that don't fit the chosen watches, or null. */
function checkWatchSettings(watches, { branch, environment }) {
  if (branch && !watches.includes("commits")) {
    return "`branch` only applies when watching **Commits**.";
  }
  if (environment && !watches.includes("deployments")) {
    return "`environment` only applies when watching **Deployments**.";
  }
  return null;
}

const WATCH_NAMES = {
  releases: "releases",
  deployments: "deployments",
  tags: "tags",
  commits: "commits",
  issues: "issues",
  pulls: "merged pull requests",
  stars: "star milestones",
};

function addRepositoryOption(builder, { autocomplete = false } = {}) {
  return builder.addStringOption((option) =>
    option
      .setName("repository")
      .setDescription("GitHub repository in owner/name format")
      .setRequired(true)
      .setMaxLength(100)
      .setAutocomplete(autocomplete),
  );
}

function addWatchOption(builder, description) {
  return builder.addStringOption((option) =>
    option
      .setName("watch")
      .setDescription(description)
      .addChoices(...WATCH_CHOICES),
  );
}

function addSubscriptionSettingOptions(builder, watchDescription) {
  return addWatchOption(builder, watchDescription)
    .addStringOption((option) =>
      option
        .setName("branch")
        .setDescription("Branch to watch when watching commits (default: the repository's default branch)")
        .setMaxLength(100),
    )
    .addStringOption((option) =>
      option
        .setName("environment")
        .setDescription("Only announce deployments to this environment, e.g. production or github-pages (default: all)")
        .setMaxLength(100),
    )
    .addChannelOption((option) =>
      option
        .setName("channel")
        .setDescription("Post this repository's announcements here instead of the server channel")
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
    )
    .addRoleOption((option) =>
      option
        .setName("ping_role")
        .setDescription("Role to ping with each announcement"),
    )
    .addBooleanOption((option) =>
      option
        .setName("prereleases")
        .setDescription("Announce pre-releases such as betas (default: yes)"),
    );
}

const commands = [
  new SlashCommandBuilder()
    .setName("repo")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setContexts(InteractionContextType.Guild)
    .setDescription("Manage repositories monitored for releases")
    .addSubcommand((subcommand) =>
      addSubscriptionSettingOptions(
        addRepositoryOption(subcommand.setName("add").setDescription("Start watching a repository (releases, deployments, tags, commits)")),
        "Watch just this (leave empty to pick several from a menu)",
      ),
    )
    .addSubcommand((subcommand) =>
      addWatchOption(
        addRepositoryOption(
          subcommand.setName("remove").setDescription("Stop watching a repository, or one of its watches"),
          { autocomplete: true },
        ),
        "Only remove this watch (default: remove all of the repository's watches)",
      ),
    )
    .addSubcommand((subcommand) =>
      addSubscriptionSettingOptions(
        addRepositoryOption(
          subcommand.setName("settings").setDescription("Change or show a watched repository's settings"),
          { autocomplete: true },
        ),
        "Which watch to change (needed when the repository has several)",
      )
        .addStringOption((option) =>
          option
            .setName("filter")
            .setDescription("Releases/tags: tag pattern like v*. Issues/PRs: label names. Comma-separated")
            .setMaxLength(200),
        )
        .addBooleanOption((option) =>
          option.setName("skip_bots").setDescription("Skip bots, [skip ci] and chore: commits (commits, issues, PRs)"),
        )
        .addBooleanOption((option) =>
          option.setName("files_only").setDescription("Only announce releases that have files to download"),
        )
        .addBooleanOption((option) =>
          option.setName("threads").setDescription("Open a discussion thread under each announcement"),
        )
        .addBooleanOption((option) =>
          option.setName("dm").setDescription("Send this watch's announcements to you by DM instead of a channel"),
        )
        .addStringOption((option) =>
          option
            .setName("digest")
            .setDescription("Post one summary a day or week instead of each item (commits, tags, issues, PRs)")
            .addChoices(
              { name: "Off (post each item)", value: "off" },
              { name: "Daily", value: "daily" },
              { name: "Weekly", value: "weekly" },
            ),
        )
        .addStringOption((option) =>
          option.setName("color").setDescription("Accent colour as hex, e.g. #5865F2").setMaxLength(7),
        )
        .addStringOption((option) =>
          option
            .setName("notes")
            .setDescription("How much of the release notes (or issue/PR text) to show")
            .addChoices(
              { name: "Full", value: "full" },
              { name: "Short (first lines)", value: "short" },
              { name: "Hidden", value: "hidden" },
            ),
        )
        .addStringOption((option) =>
          option
            .setName("title")
            .setDescription("Release title, using {repo}, {version} and {name}, e.g. \"{name} is out!\"")
            .setMaxLength(150),
        )
        .addStringOption((option) =>
          option
            .setName("reset")
            .setDescription("Clear a setting")
            .addChoices(
              { name: "Channel (use the server channel)", value: "channel" },
              { name: "Ping role (no ping)", value: "ping_role" },
              { name: "Filter (announce everything)", value: "filter" },
              { name: "Colour (default)", value: "color" },
              { name: "Title (default)", value: "title" },
            ),
        ),
    )
    .addSubcommand((subcommand) =>
      addWatchOption(
        addRepositoryOption(
          subcommand.setName("pause").setDescription("Stop posting a watch without deleting it"),
          { autocomplete: true },
        ),
        "Only pause this watch (default: pause every watch of the repository)",
      ),
    )
    .addSubcommand((subcommand) =>
      addWatchOption(
        addRepositoryOption(
          subcommand.setName("resume").setDescription("Start posting a paused watch again"),
          { autocomplete: true },
        ),
        "Only resume this watch (default: resume every watch of the repository)",
      ),
    )
    .addSubcommand((subcommand) =>
      subcommand.setName("list").setDescription("Show monitored repositories"),
    ),
  new SlashCommandBuilder()
    .setName("channel")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setContexts(InteractionContextType.Guild)
    .setDescription("Configure the release announcement channel")
    .addSubcommand((subcommand) =>
      subcommand
        .setName("set")
        .setDescription("Choose where release announcements are sent")
        .addChannelOption((option) =>
          option
            .setName("channel")
            .setDescription("Text channel for release announcements")
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
            .setRequired(true),
        ),
    )
    .addSubcommand((subcommand) =>
      subcommand.setName("show").setDescription("Show the announcement channel"),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName("updates")
        .setDescription("Choose where occasional news about the bot itself is sent, or turn it off")
        .addStringOption((option) =>
          option
            .setName("send_to")
            .setDescription("Where bot updates go")
            .setRequired(true)
            .addChoices(
              { name: "Let the bot decide (default)", value: "default" },
              { name: "The server owner's DMs", value: "dm" },
              { name: "The announcement channel", value: "channel" },
              { name: "Off", value: "off" },
            ),
        ),
    ),
  addRepositoryOption(
    new SlashCommandBuilder()
      .setName("announce")
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
      .setContexts(InteractionContextType.Guild)
      .setDescription("Post an announcement now: a release, tag, commit or deployment"),
    { autocomplete: true },
  )
    .addStringOption((option) =>
      option
        .setName("watch")
        .setDescription("What to announce (default: releases)")
        .addChoices(...WATCH_CHOICES),
    )
    .addStringOption((option) =>
      option
        .setName("version")
        .setDescription("Release or tag name (for example v1.2.0), or \"latest\" (default)")
        .setMaxLength(100),
    )
    .addBooleanOption((option) =>
      option
        .setName("prereleases")
        .setDescription("Let \"latest\" pick a pre-release (default: no)"),
    )
    .addRoleOption((option) =>
      option
        .setName("ping_role")
        .setDescription("Role to ping with this announcement"),
    ),
  new SlashCommandBuilder()
    .setName("status")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setContexts(InteractionContextType.Guild)
    .setDescription("Show when repositories were last checked and any errors"),
  new SlashCommandBuilder()
    .setName("latest")
    .setContexts(InteractionContextType.Guild)
    .setDescription("Show a repository's latest release with download buttons (only you see it)")
    .addStringOption((option) =>
      option
        .setName("repository")
        .setDescription("GitHub repository in owner/name format")
        .setRequired(true)
        .setMaxLength(100),
    )
    .addBooleanOption((option) =>
      option.setName("prereleases").setDescription("Include pre-releases (default: no)"),
    ),
  new SlashCommandBuilder()
    .setName("github")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setContexts(InteractionContextType.Guild)
    .setDescription("Connect this server's own GitHub, for private repositories")
    .addSubcommand((subcommand) =>
      subcommand.setName("connect").setDescription("Install the GitHub app on your account or organization for this server"),
    )
    .addSubcommand((subcommand) =>
      subcommand.setName("status").setDescription("Show which GitHub account this server is connected to"),
    )
    .addSubcommand((subcommand) =>
      subcommand.setName("disconnect").setDescription("Stop using this server's GitHub connection"),
    ),
  new SlashCommandBuilder()
    .setName("help")
    .setDescription("Show what the bot does and its commands"),
];

// Commands only for the bot's owner. They're registered in the owner's own
// server (OWNER_GUILD_ID) only, so nobody else sees them.
const ownerCommands = [
  new SlashCommandBuilder()
    .setName("broadcast")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .setContexts(InteractionContextType.Guild)
    .setDescription("Bot owner: send an update to every server")
    .addStringOption((option) =>
      option
        .setName("send_to")
        .setDescription("Where it goes (servers can change this with /channel updates)")
        .setRequired(true)
        .addChoices(
          { name: "Server owners' DMs", value: "dm" },
          { name: "Announcement channels (owner's DMs if none)", value: "channel" },
        ),
    )
    .addStringOption((option) =>
      option
        .setName("style")
        .setDescription("A normal message or an embed (default: normal message)")
        .addChoices(
          { name: "Normal message", value: "text" },
          { name: "Embed", value: "embed" },
        ),
    ),
];

const BOT_SUMMARY = "Announces new GitHub releases, deployments (like website updates), tags, commits, issues and merged pull requests in your Discord server, with download buttons and optional role pings.";

// Permissions requested by the "Add to your server" button:
// View Channels, Send Messages, Embed Links, and Mention @everyone, @here,
// and All Roles (so ping_role works for roles that aren't mentionable).
const INVITE_PERMISSIONS = (
  PermissionFlagsBits.ViewChannel
  | PermissionFlagsBits.SendMessages
  | PermissionFlagsBits.EmbedLinks
  | PermissionFlagsBits.MentionEveryone
  | PermissionFlagsBits.CreatePublicThreads
  | PermissionFlagsBits.SendMessagesInThreads
).toString();

// Shown by /help, in this order.
const COMMAND_HELP = [
  ["help", "Show what the bot does and its commands"],
  ["channel set", "Choose the announcement channel"],
  ["channel show", "Show the announcement channel"],
  ["channel updates", "Choose where news about the bot itself goes, or turn it off"],
  ["repo add", "Watch releases, deployments, tags, commits, issues, merged PRs or stars (pick several)"],
  ["repo settings", "Channel, ping, filters, threads, DMs, daily/weekly digest, colour and title"],
  ["repo pause", "Stop posting a watch, or a whole repository, without deleting it"],
  ["repo resume", "Start posting a paused watch again"],
  ["repo list", "List watched repositories"],
  ["repo remove", "Stop watching a repository"],
  ["announce", "Post a release, tag, commit or deployment now"],
  ["latest", "See a repository's latest release (anyone can use it; only you see it)"],
  ["github connect", "Connect your own GitHub so this server can watch private repositories"],
  ["status", "See when repositories were last checked and any errors"],
];

/**
 * A clickable command mention such as </repo add:123>, or plain /repo add when
 * the command's ID isn't known yet.
 */
function commandMention(path, commandIds = {}) {
  const id = commandIds[path.split(" ")[0]];
  return id ? `</${path}:${id}>` : `/${path}`;
}

/** The "Add to Discord" link. With `guildId`, the server is already chosen. */
function inviteUrl(clientId, { guildId = null } = {}) {
  const url = new URL("https://discord.com/oauth2/authorize");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("permissions", INVITE_PERMISSIONS);
  url.searchParams.set("scope", "bot applications.commands");
  if (guildId) {
    url.searchParams.set("guild_id", guildId);
    url.searchParams.set("disable_guild_select", "true");
  }
  return url.toString();
}

function buildHelpMessage(commandIds = {}, { clientId = null, supportServerUrl = null } = {}) {
  const buttons = [
    clientId ? linkButton("Add to your server", inviteUrl(clientId)) : null,
    supportServerUrl ? linkButton("Join support server", supportServerUrl) : null,
  ].filter(Boolean);
  const message = v2Message(0x0969da, [
    text(`-# Help\n## GitHub Releases\n${BOT_SUMMARY}`),
    separator(),
    text([
      "### Commands",
      ...COMMAND_HELP.map(([path, description]) => `${commandMention(path, commandIds)}\n-# ${description}`),
    ].join("\n")),
    separator(),
    text("-# Setup and announcement commands need the **Manage Server** permission."),
    ...(buttons.length ? [{ type: 1, components: buttons }] : []),
  ]);
  return { ...message, flags: message.flags | MessageFlags.Ephemeral };
}

/** The message posted when the bot joins a server. */
function buildWelcomeMessage(commandIds = {}, { supportServerUrl = null } = {}) {
  const buttons = [
    supportServerUrl ? linkButton("Join support server", supportServerUrl) : null,
  ].filter(Boolean);
  return v2Message(0x5865f2, [
    text(`## Thanks for adding GitHub Releases!\n${BOT_SUMMARY}`),
    separator(),
    text([
      "### Get started",
      `1. ${commandMention("channel set", commandIds)} to choose where announcements go`,
      `2. ${commandMention("repo add", commandIds)} to watch a repository (pick releases, deployments, tags or commits)`,
      `3. That's it. New activity is posted automatically. Use ${commandMention("announce", commandIds)} to post something right away.`,
      "",
      `-# Setup commands need the **Manage Server** permission. See ${commandMention("help", commandIds)} for everything else.`,
    ].join("\n")),
    ...(buttons.length ? [{ type: 1, components: buttons }] : []),
  ]);
}

function normalizeRepository(input) {
  const repository = input.trim();
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\/[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/.test(repository)) {
    throw new Error("Use the format `owner/repository` (for example, `nodejs/node`).");
  }
  return repository;
}

function normalizeBranch(input) {
  const branch = input?.trim();
  if (!branch) {
    return null;
  }
  if (/[\s~^:?*[\\]|\.\.|^\/|\/$/.test(branch)) {
    throw new Error("That isn't a valid branch name.");
  }
  return branch;
}

function normalizeEnvironment(input) {
  const environment = input?.trim();
  if (!environment) {
    return null;
  }
  if (/[\u0000-\u001f]/.test(environment)) {
    throw new Error("That isn't a valid environment name.");
  }
  return environment;
}

/** Splits lines into Discord-safe pages with a header on the first page. */
function paginate(header, lines, emptyMessage) {
  if (lines.length === 0) {
    return [emptyMessage];
  }
  const pages = [];
  let page = header;
  for (const line of lines) {
    if (page.length + line.length + 1 > 1800) {
      pages.push(page.trimEnd());
      page = "Continued:\n";
    }
    page += `${line}\n`;
  }
  pages.push(page.trimEnd());
  return pages;
}

function formatRepositoryPages(repositories) {
  const count = repositories.length;
  return paginate(
    `Monitoring ${count} ${count === 1 ? "repository" : "repositories"}:\n`,
    repositories.map((repository) => `• \`${repository}\``),
    "No repositories are being monitored. Use `/repo add` to add one.",
  );
}

function describeSubscription(subscription) {
  const watch = subscription.watch ?? "releases";
  let what = WATCH_NAMES[watch] ?? watch;
  if (watch === "commits") {
    what = `commits on ${subscription.branch ? `\`${subscription.branch}\`` : "default branch"}`;
  } else if (watch === "deployments" && subscription.environment) {
    what = `deployments to \`${subscription.environment}\``;
  }
  const parts = [what];
  if (watch === "releases" && subscription.include_prereleases === false) {
    parts.push("no pre-releases");
  }
  if (subscription.channel_id) {
    parts.push(`<#${subscription.channel_id}>`);
  }
  if (subscription.ping_role_id) {
    parts.push(`pings <@&${subscription.ping_role_id}>`);
  }
  if (subscription.dm) {
    parts.push(subscription.added_by ? `DMs <@${subscription.added_by}>` : "DMs");
  }
  if (subscription.filter) {
    parts.push(`filter \`${subscription.filter}\``);
  }
  if (subscription.skip_bots) {
    parts.push("skips bots");
  }
  if (subscription.files_only) {
    parts.push("only with files");
  }
  if (subscription.threads) {
    parts.push("threads");
  }
  if (subscription.digest) {
    parts.push(`${subscription.digest} digest`);
  }
  if (Number.isInteger(subscription.color)) {
    parts.push(`colour #${subscription.color.toString(16).padStart(6, "0")}`);
  }
  if (subscription.notes && subscription.notes !== "full") {
    parts.push(`${subscription.notes} notes`);
  }
  if (subscription.title) {
    parts.push(`title "${subscription.title}"`);
  }
  if (subscription.paused) {
    parts.push("paused");
  }
  return parts.join(" · ");
}

function relativeTime(milliseconds) {
  return `<t:${Math.floor(milliseconds / 1000)}:R>`;
}

async function sendPages(interaction, pages) {
  await interaction.reply({ content: pages[0], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  for (const page of pages.slice(1)) {
    await interaction.followUp({ content: page, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  }
}

async function ensureManager(interaction) {
  if (!interaction.inGuild()) {
    await interaction.reply({ content: "These commands can only be used in a server.", flags: MessageFlags.Ephemeral });
    return false;
  }
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    await interaction.reply({
      content: "You need the **Manage Server** permission to change bot settings.",
      flags: MessageFlags.Ephemeral,
    });
    return false;
  }
  return true;
}

/** Returns an error message if the bot can't post in the channel, otherwise null. */
function checkChannelPermissions(channel, interaction) {
  // The person must be able to post there themselves, so Manage Server alone
  // can't be used to post in channels they're kept out of.
  const memberPermissions = interaction.member ? channel.permissionsFor?.(interaction.member) : null;
  if (!memberPermissions?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages])) {
    return `You need to be able to view and send messages in <#${channel.id}> to choose it.`;
  }
  const permissions = channel.permissionsFor?.(interaction.client.user);
  const required = [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.EmbedLinks,
  ];
  if (!permissions?.has(required)) {
    return `I need **View Channel**, **Send Messages**, and **Embed Links** permissions in <#${channel.id}>.`;
  }
  return null;
}

/** Returns [roleId, warning]. Throws for roles that can't be used. */
function checkPingRole(role, interaction) {
  if (!role) {
    return [null, null];
  }
  if (role.id === interaction.guildId) {
    throw new Error("Pinging @everyone isn't supported. Pick a specific role.");
  }
  if (role.managed) {
    throw new Error(`**${role.name}** is managed by an integration and can't be pinged. Pick another role.`);
  }
  if (role.mentionable === false && !interaction.memberPermissions?.has(PermissionFlagsBits.MentionEveryone)) {
    // Otherwise someone without that permission could use the bot to ping a
    // role they aren't allowed to ping themselves.
    throw new Error(`**${role.name}** isn't mentionable, and you don't have the **Mention @everyone, @here, and All Roles** permission. Pick a mentionable role, or ask someone with that permission.`);
  }
  const canMentionAll = interaction.appPermissions?.has(PermissionFlagsBits.MentionEveryone);
  const warning = role.mentionable === false && !canMentionAll
    ? `Note: **${role.name}** isn't mentionable, so members won't be notified. Turn on "Allow anyone to @mention this role" in its settings, or give me the **Mention @everyone, @here, and All Roles** permission.`
    : null;
  return [role.id, warning];
}

/**
 * Which GitHub client a server uses, and whether it may watch a repository.
 * Shared by the slash commands and the dashboard.
 */
function createRepositoryGuard({ github, githubFor = () => null, canUsePrivateRepositories = () => false }) {
  const clientFor = (guildId) => githubFor(guildId) ?? github;
  return {
    clientFor,
    /**
     * The bot's GitHub token may see private repositories. Only servers the bot
     * owner trusts may use those; everyone else gets the same answer as for a
     * repository that doesn't exist, so private names aren't revealed.
     */
    async checkRepositoryAllowed(guildId, repository) {
      if (canUsePrivateRepositories(guildId)) {
        return;
      }
      const info = await clientFor(guildId).getRepository(repository);
      if (info.private) {
        throw new Error(`Repository ${repository} was not found or is not accessible.`);
      }
    },
  };
}


module.exports = {
  BOT_SUMMARY,
  buildWelcomeMessage,
  COMMAND_HELP,
  buildHelpMessage,
  inviteUrl,
  commandMention,
  commands,
  ownerCommands,
  formatRepositoryPages,
  normalizeRepository,
  normalizeBranch,
  normalizeEnvironment,
  parseColor,
  checkWatchSettings,
  checkChannelPermissions,
  checkPingRole,
  createRepositoryGuard,
  describeSubscription,
  paginate,
  relativeTime,
  sendPages,
  ensureManager,
  INVITE_PERMISSIONS,
  SETTING_WATCHES,
  WATCH_LABELS,
  WATCH_DESCRIPTIONS,
  WATCH_NAMES,
  WATCH_TYPES,
};

module.exports.createCommandHandler = require("./handler").createCommandHandler;

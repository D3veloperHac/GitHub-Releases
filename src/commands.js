const {
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} = require("discord.js");
const {
  createReleaseMessage,
  linkButton,
  separator,
  text,
  v2Message,
} = require("./format");
const { createBaseline, sendAnnouncement } = require("./poller");
const { WATCH_TYPES } = require("./database");

const WATCH_CHOICES = [
  { name: "Releases", value: "releases" },
  { name: "Tags", value: "tags" },
  { name: "Commits", value: "commits" },
  { name: "Deployments (website updates)", value: "deployments" },
];

const WATCH_LABELS = Object.fromEntries(WATCH_CHOICES.map((choice) => [choice.value, choice.name]));
const WATCH_NAMES = {
  releases: "releases",
  deployments: "deployments",
  tags: "tags",
  commits: "commits",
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
    .setDescription("Manage repositories monitored for releases")
    .addSubcommand((subcommand) =>
      addSubscriptionSettingOptions(
        addRepositoryOption(subcommand.setName("add").setDescription("Start watching a repository (run again to add more watches)")),
        "What to announce (default: releases). Add a repository again to watch more things",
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
      ).addStringOption((option) =>
        option
          .setName("reset")
          .setDescription("Clear a setting")
          .addChoices(
            { name: "Channel (use the server channel)", value: "channel" },
            { name: "Ping role (no ping)", value: "ping_role" },
          ),
      ),
    )
    .addSubcommand((subcommand) =>
      subcommand.setName("list").setDescription("Show monitored repositories"),
    ),
  new SlashCommandBuilder()
    .setName("channel")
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
    ),
  addRepositoryOption(
    new SlashCommandBuilder()
      .setName("announce")
      .setDescription("Post a release announcement now"),
    { autocomplete: true },
  )
    .addStringOption((option) =>
      option
        .setName("version")
        .setDescription("Release tag (for example v1.2.0), or \"latest\" (default)")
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
    .setDescription("Show when repositories were last checked and any errors"),
  new SlashCommandBuilder()
    .setName("help")
    .setDescription("Show what the bot does and its commands"),
];

const BOT_SUMMARY = "Announces new GitHub releases, deployments (like website updates), tags and commits in your Discord server, with download buttons and optional role pings.";

// Permissions requested by the "Add to your server" button:
// View Channels, Send Messages, Embed Links, and Mention @everyone, @here,
// and All Roles (so ping_role works for roles that aren't mentionable).
const INVITE_PERMISSIONS = (
  PermissionFlagsBits.ViewChannel
  | PermissionFlagsBits.SendMessages
  | PermissionFlagsBits.EmbedLinks
  | PermissionFlagsBits.MentionEveryone
).toString();

// Shown by /help, in this order.
const COMMAND_HELP = [
  ["help", "Show this help"],
  ["channel set", "Choose the announcement channel"],
  ["channel show", "Show the announcement channel"],
  ["repo add", "Start watching a repository (releases, deployments, tags or commits)"],
  ["repo settings", "Change a repository's watch mode, channel, ping role or pre-releases"],
  ["repo list", "List watched repositories"],
  ["repo remove", "Stop watching a repository"],
  ["announce", "Post a release now (latest or a specific version)"],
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

function inviteUrl(clientId) {
  const url = new URL("https://discord.com/oauth2/authorize");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("permissions", INVITE_PERMISSIONS);
  url.searchParams.set("scope", "bot applications.commands");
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
  return parts.join(" · ");
}

function relativeTime(milliseconds) {
  return `<t:${Math.floor(milliseconds / 1000)}:R>`;
}

async function sendPages(interaction, pages) {
  await interaction.reply({ content: pages[0], ephemeral: true, allowedMentions: { parse: [] } });
  for (const page of pages.slice(1)) {
    await interaction.followUp({ content: page, ephemeral: true, allowedMentions: { parse: [] } });
  }
}

async function ensureManager(interaction) {
  if (!interaction.inGuild()) {
    await interaction.reply({ content: "These commands can only be used in a server.", ephemeral: true });
    return false;
  }
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    await interaction.reply({
      content: "You need the **Manage Server** permission to change bot settings.",
      ephemeral: true,
    });
    return false;
  }
  return true;
}

/** Returns an error message if the bot can't post in the channel, otherwise null. */
function checkChannelPermissions(channel, botUser) {
  const permissions = channel.permissionsFor?.(botUser);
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
  const canMentionAll = interaction.appPermissions?.has(PermissionFlagsBits.MentionEveryone);
  const warning = role.mentionable === false && !canMentionAll
    ? `Note: **${role.name}** isn't mentionable, so members won't be notified. Turn on "Allow anyone to @mention this role" in its settings, or give me the **Mention @everyone, @here, and All Roles** permission.`
    : null;
  return [role.id, warning];
}

function createCommandHandler({
  store,
  github,
  getPollerStatus = () => null,
  getCommandIds = () => ({}),
  clientId = null,
  supportServerUrl = null,
  pollIntervalSeconds = 300,
  hasGithubToken = false,
}) {
  async function handleAutocomplete(interaction) {
    if (!interaction.inGuild()) {
      await interaction.respond([]);
      return;
    }
    const focused = interaction.options.getFocused(true);
    if (focused.name !== "repository") {
      await interaction.respond([]);
      return;
    }
    const query = String(focused.value).toLowerCase();
    const choices = [...new Set(store.listSubscriptions(interaction.guildId).map((subscription) => subscription.repository))]
      .filter((repository) => repository.toLowerCase().includes(query))
      .slice(0, 25)
      .map((repository) => ({ name: repository, value: repository }));
    await interaction.respond(choices);
  }

  async function handleAdd(interaction, repository) {
    const guildId = interaction.guildId;
    const watch = interaction.options.getString("watch") ?? "releases";
    if (!WATCH_TYPES.includes(watch)) {
      throw new Error("Choose what to watch: releases, deployments, tags or commits.");
    }
    const branch = normalizeBranch(interaction.options.getString("branch"));
    if (branch && watch !== "commits") {
      throw new Error("`branch` only applies when `watch` is **Commits**.");
    }
    const environment = normalizeEnvironment(interaction.options.getString("environment"));
    if (environment && watch !== "deployments") {
      throw new Error("`environment` only applies when `watch` is **Deployments**.");
    }
    const channel = interaction.options.getChannel("channel");
    if (channel) {
      const problem = checkChannelPermissions(channel, interaction.client.user);
      if (problem) {
        throw new Error(problem);
      }
    }
    const [pingRoleId, warning] = checkPingRole(interaction.options.getRole("ping_role"), interaction);
    const includePrereleases = interaction.options.getBoolean("prereleases") ?? true;

    if (store.getSubscription(guildId, repository, watch)) {
      await interaction.reply({
        content: `**${repository}** already has a **${WATCH_NAMES[watch] ?? watch}** watch. Use \`/repo settings\` to change it.`,
        ephemeral: true,
      });
      return;
    }
    const otherWatches = store.listRepositorySubscriptions(guildId, repository);

    await interaction.deferReply({ ephemeral: true });
    try {
      const baseline = await createBaseline(github, { repository, watch, branch, environment });
      store.addSubscription(guildId, repository, baseline.last_release_id, {
        watch,
        branch,
        environment,
        channelId: channel?.id ?? null,
        pingRoleId,
        includePrereleases,
        checkpoint: baseline.checkpoint,
      });
      const subscription = store.getSubscription(guildId, repository, watch);
      const lines = [
        `Now watching **${repository}** (${describeSubscription(subscription)}).`,
        "Existing activity was recorded as the starting point; only new activity will be announced.",
      ];
      if (otherWatches.length > 0) {
        lines.push(`It also has: ${otherWatches.map((other) => WATCH_NAMES[other.watch] ?? other.watch).join(", ")}.`);
      }
      const watches = new Set([watch, ...otherWatches.map((other) => other.watch)]);
      if (watches.has("releases") && watches.has("tags")) {
        lines.push("Note: every release also has a tag, so with both **releases** and **tags** each version is announced twice.");
      }
      if (!channel && !store.getChannel(guildId)) {
        lines.push("No announcement channel is set yet. Use `/channel set` to choose one.");
      }
      if (warning) {
        lines.push(warning);
      }
      await interaction.editReply({ content: lines.join("\n"), allowedMentions: { parse: [] } });
    } catch (error) {
      await interaction.editReply(`Couldn't add **${repository}**: ${error.message}`);
    }
  }

  /** The watch a command is about: the one chosen, or the repository's only one. */
  function pickWatch(guildId, repository, watch) {
    const all = store.listRepositorySubscriptions(guildId, repository);
    if (all.length === 0) {
      throw new Error(`**${repository}** isn't being watched. Use \`/repo add\` first.`);
    }
    if (watch) {
      const found = all.find((subscription) => subscription.watch === watch);
      if (!found) {
        throw new Error(`**${repository}** has no **${WATCH_NAMES[watch] ?? watch}** watch. It has: ${all.map((item) => WATCH_NAMES[item.watch] ?? item.watch).join(", ")}.\nTo start watching ${WATCH_NAMES[watch] ?? watch} too, use ${commandMention("repo add", getCommandIds())} with \`repository:${repository}\` and \`watch:${WATCH_LABELS[watch] ?? watch}\`. ${commandMention("repo settings", getCommandIds())} only changes watches that already exist.`);
      }
      return { subscription: found, all };
    }
    if (all.length > 1) {
      return { subscription: null, all };
    }
    return { subscription: all[0], all };
  }

  async function handleSettings(interaction, repository) {
    const guildId = interaction.guildId;
    const watchOption = interaction.options.getString("watch");
    const branchInput = interaction.options.getString("branch");
    const environmentInput = interaction.options.getString("environment");
    const channel = interaction.options.getChannel("channel");
    const role = interaction.options.getRole("ping_role");
    const prereleases = interaction.options.getBoolean("prereleases");
    const reset = interaction.options.getString("reset");
    const anyChange = branchInput !== null || environmentInput !== null || channel || role || prereleases !== null || reset;

    const { subscription, all } = pickWatch(guildId, repository, watchOption);
    if (!subscription) {
      // Several watches and none chosen: show them all, or ask which to change.
      const lines = all.map((item) => `• ${describeSubscription(item)}`);
      await interaction.reply({
        content: anyChange
          ? `**${repository}** has several watches. Choose one with the \`watch\` option:\n${lines.join("\n")}`
          : `**${repository}**:\n${lines.join("\n")}`,
        ephemeral: true,
        allowedMentions: { parse: [] },
      });
      return;
    }
    const watch = subscription.watch;

    const changes = {};
    const notes = [];
    let newBranch = subscription.branch ?? null;
    if (branchInput !== null) {
      if (watch !== "commits") {
        throw new Error("`branch` only applies to a **commits** watch.");
      }
      newBranch = normalizeBranch(branchInput);
    }
    let newEnvironment = subscription.environment ?? null;
    if (environmentInput !== null) {
      if (watch !== "deployments") {
        throw new Error("`environment` only applies to a **deployments** watch.");
      }
      newEnvironment = normalizeEnvironment(environmentInput);
    }
    if (prereleases !== null && watch !== "releases") {
      throw new Error("`prereleases` only applies to a **releases** watch.");
    }
    if (channel) {
      const problem = checkChannelPermissions(channel, interaction.client.user);
      if (problem) {
        throw new Error(problem);
      }
      changes.channel_id = channel.id;
    }
    if (role) {
      const [pingRoleId, warning] = checkPingRole(role, interaction);
      changes.ping_role_id = pingRoleId;
      if (warning) {
        notes.push(warning);
      }
    }
    if (reset === "channel") {
      if (channel) {
        throw new Error("Choose either `channel` or `reset: Channel`, not both.");
      }
      changes.channel_id = null;
    }
    if (reset === "ping_role") {
      if (role) {
        throw new Error("Choose either `ping_role` or `reset: Ping role`, not both.");
      }
      changes.ping_role_id = null;
    }
    if (prereleases !== null) {
      changes.include_prereleases = prereleases;
    }

    const targetChanged = newBranch !== (subscription.branch ?? null)
      || newEnvironment !== (subscription.environment ?? null);
    if (Object.keys(changes).length === 0 && !targetChanged) {
      await interaction.reply({
        content: `**${repository}**: ${describeSubscription(subscription)}`,
        ephemeral: true,
        allowedMentions: { parse: [] },
      });
      return;
    }

    await interaction.deferReply({ ephemeral: true });
    try {
      if (targetChanged) {
        const baseline = await createBaseline(github, {
          repository,
          watch,
          branch: newBranch,
          environment: newEnvironment,
        });
        Object.assign(changes, { branch: newBranch, environment: newEnvironment, ...baseline });
        notes.push("What's watched changed, so the current state was recorded as the new starting point.");
      }
      store.updateSubscription(guildId, repository, watch, changes);
      const updated = store.getSubscription(guildId, repository, watch);
      await interaction.editReply({
        content: [`Updated **${repository}**: ${describeSubscription(updated)}`, ...notes].join("\n"),
        allowedMentions: { parse: [] },
      });
    } catch (error) {
      await interaction.editReply(`Couldn't update **${repository}**: ${error.message}`);
    }
  }

  async function handleRepo(interaction) {
    const guildId = interaction.guildId;
    const subcommand = interaction.options.getSubcommand();

    if (subcommand === "list") {
      const byRepository = new Map();
      for (const subscription of store.listSubscriptions(guildId)) {
        const key = subscription.repository.toLowerCase();
        if (!byRepository.has(key)) {
          byRepository.set(key, []);
        }
        byRepository.get(key).push(subscription);
      }
      const count = byRepository.size;
      const lines = [...byRepository.values()].map((watches) => (watches.length === 1
        ? `• \`${watches[0].repository}\`: ${describeSubscription(watches[0])}`
        : [`• \`${watches[0].repository}\``, ...watches.map((item) => `  ◦ ${describeSubscription(item)}`)].join("\n")));
      await sendPages(interaction, paginate(
        `Watching ${count} ${count === 1 ? "repository" : "repositories"}:\n`,
        lines,
        "No repositories are being watched. Use `/repo add` to add one.",
      ));
      return;
    }

    let repository;
    try {
      repository = normalizeRepository(interaction.options.getString("repository", true));
    } catch (error) {
      await interaction.reply({ content: error.message, ephemeral: true });
      return;
    }

    if (subcommand === "remove") {
      const watch = interaction.options.getString("watch");
      const removed = store.removeSubscription(guildId, repository, watch);
      const remaining = store.listRepositorySubscriptions(guildId, repository);
      let content;
      if (!removed) {
        content = watch
          ? `**${repository}** has no **${WATCH_NAMES[watch] ?? watch}** watch.`
          : `**${repository}** wasn't being watched.`;
      } else if (watch) {
        content = `Stopped watching **${WATCH_NAMES[watch] ?? watch}** for **${repository}**.`
          + (remaining.length ? ` Still watching: ${remaining.map((item) => WATCH_NAMES[item.watch] ?? item.watch).join(", ")}.` : "");
      } else {
        content = `Stopped watching **${repository}**${removed > 1 ? ` (${removed} watches)` : ""}.`;
      }
      await interaction.reply({ content, ephemeral: true });
      return;
    }

    try {
      if (subcommand === "add") {
        await handleAdd(interaction, repository);
      } else {
        await handleSettings(interaction, repository);
      }
    } catch (error) {
      if (interaction.deferred || interaction.replied) {
        throw error;
      }
      await interaction.reply({ content: error.message, ephemeral: true, allowedMentions: { parse: [] } });
    }
  }

  async function handleChannel(interaction) {
    const guildId = interaction.guildId;
    const subcommand = interaction.options.getSubcommand();
    if (subcommand === "set") {
      const channel = interaction.options.getChannel("channel", true);
      const problem = checkChannelPermissions(channel, interaction.client.user);
      if (problem) {
        await interaction.reply({ content: problem, ephemeral: true });
        return;
      }
      store.setChannel(guildId, channel.id);
      const published = channel.type === ChannelType.GuildAnnouncement
        ? " It's an Announcement channel, so posts will also be published to servers that follow it."
        : "";
      await interaction.reply({
        content: `Release announcements will be sent to <#${channel.id}>.${published}`,
        ephemeral: true,
      });
      return;
    }

    const channelId = store.getChannel(guildId);
    await interaction.reply({
      content: channelId
        ? `Release announcements are sent to <#${channelId}>.`
        : "No announcement channel is set. Use `/channel set` to choose one.",
      ephemeral: true,
    });
  }

  async function handleAnnounce(interaction) {
    let repository;
    let pingRoleId;
    try {
      repository = normalizeRepository(interaction.options.getString("repository", true));
      [pingRoleId] = checkPingRole(interaction.options.getRole("ping_role"), interaction);
    } catch (error) {
      await interaction.reply({ content: error.message, ephemeral: true });
      return;
    }
    const requested = interaction.options.getString("version")?.trim() || "latest";
    const includePrereleases = interaction.options.getBoolean("prereleases") ?? false;

    const subscription = store.getSubscription(interaction.guildId, repository, "releases")
      ?? store.getSubscription(interaction.guildId, repository);
    const channelId = subscription?.channel_id || store.getChannel(interaction.guildId);
    if (!channelId) {
      await interaction.reply({
        content: "No announcement channel is set. Use `/channel set` to choose one.",
        ephemeral: true,
      });
      return;
    }

    await interaction.deferReply({ ephemeral: true });
    try {
      const release = requested.toLowerCase() === "latest"
        ? await github.getLatestRelease(repository, { includePrereleases })
        : await github.getReleaseByTag(repository, requested);
      if (!release) {
        await interaction.editReply(includePrereleases
          ? `**${repository}** has no releases yet.`
          : `**${repository}** has no stable releases. Set \`prereleases: True\` to include pre-releases.`);
        return;
      }

      const channel = await interaction.client.channels.fetch(channelId);
      if (!channel?.isTextBased() || typeof channel.send !== "function") {
        await interaction.editReply("The announcement channel is unavailable. Use `/channel set` to choose another.");
        return;
      }
      await sendAnnouncement(channel, createReleaseMessage(repository, release, { pingRoleId }));
      await interaction.editReply(
        `Announced **${repository} ${release.tag_name || "release"}** in <#${channelId}>.`,
      );
    } catch (error) {
      await interaction.editReply(`Couldn't announce **${repository}**: ${error.message}`);
    }
  }

  async function handleStatus(interaction) {
    const status = getPollerStatus() ?? {};
    const subscriptions = store.listSubscriptions(interaction.guildId);
    const header = [
      `**Checks:** every ${Math.round(pollIntervalSeconds / 60) || 1} min`
        + (status.lastPollFinishedAt ? ` · last finished ${relativeTime(status.lastPollFinishedAt)}` : " · no check has finished yet")
        + (status.lastPollStartedAt ? ` · next ${relativeTime(status.lastPollStartedAt + pollIntervalSeconds * 1000)}` : ""),
      `**GitHub token:** ${hasGithubToken ? "set" : "not set (lower rate limit, public repositories only)"}`,
      `**Server channel:** ${store.getChannel(interaction.guildId) ? `<#${store.getChannel(interaction.guildId)}>` : "not set"}`,
      "",
      "",
    ].join("\n");
    const lines = subscriptions.map((subscription) => {
      const checked = subscription.last_checked_at ? `checked ${relativeTime(subscription.last_checked_at)}` : "not checked yet";
      const state = subscription.last_error ? `⚠️ ${subscription.last_error.slice(0, 200)}` : "✅ OK";
      return `• \`${subscription.repository}\` (${subscription.watch ?? "releases"}): ${state}, ${checked}`;
    });
    await sendPages(interaction, paginate(header, lines, `${header}No repositories are being monitored.`));
  }

  async function handleCommand(interaction) {
    if (interaction.isAutocomplete?.()) {
      await handleAutocomplete(interaction);
      return;
    }
    if (interaction.commandName === "help") {
      await interaction.reply(buildHelpMessage(getCommandIds(), { clientId, supportServerUrl }));
      return;
    }
    if (!["repo", "channel", "announce", "status"].includes(interaction.commandName)) {
      return;
    }
    if (!await ensureManager(interaction)) {
      return;
    }

    if (interaction.commandName === "repo") {
      await handleRepo(interaction);
    } else if (interaction.commandName === "channel") {
      await handleChannel(interaction);
    } else if (interaction.commandName === "announce") {
      await handleAnnounce(interaction);
    } else {
      await handleStatus(interaction);
    }
  }

  return handleCommand;
}

module.exports = {
  buildHelpMessage,
  inviteUrl,
  commandMention,
  commands,
  createCommandHandler,
  formatRepositoryPages,
  normalizeRepository,
  normalizeBranch,
  WATCH_TYPES,
};

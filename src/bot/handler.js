const { ChannelType, MessageFlags, PermissionFlagsBits } = require("discord.js");
const {
  createCommitsMessage,
  createDeploymentMessage,
  createReleaseMessage,
  createTagMessage,
  createIssueMessage,
  createPullMessage,
  createStarMessage,
  linkButton,
  text,
} = require("./format");
const { createBaseline, getDeploymentChanges, sendAnnouncement, starMilestone } = require("./poller");
const { WATCH_TYPES } = require("../db");
const { buildBroadcastMessage, normalizeBroadcast } = require("./broadcast");
const {
  WATCH_LABELS,
  WATCH_DESCRIPTIONS,
  SETTING_WATCHES,
  parseColor,
  checkWatchSettings,
  WATCH_NAMES,
  commandMention,
  buildHelpMessage,
  normalizeRepository,
  normalizeBranch,
  normalizeEnvironment,
  paginate,
  describeSubscription,
  relativeTime,
  sendPages,
  ensureManager,
  checkChannelPermissions,
  checkPingRole,
  createRepositoryGuard,
} = require("./commands");

function createCommandHandler({
  store,
  github,
  getPollerStatus = () => null,
  getCommandIds = () => ({}),
  clientId = null,
  supportServerUrl = null,
  pollIntervalSeconds = 300,
  hasGithubToken = false,
  canUsePrivateRepositories = () => false,
  // The server's own GitHub connection (GitHub App), or the bot's client.
  githubFor = () => null,
  githubApp = null,
  isBotOwner = () => false,
  broadcaster = null,
}) {
  const { clientFor, checkRepositoryAllowed } = createRepositoryGuard({ github, githubFor, canUsePrivateRepositories });
  const latestCooldowns = new Map();
  // Open /github connect replies, so they can be updated once GitHub finishes.
  const pendingConnects = new Map();

  async function handleAutocomplete(interaction) {
    if (!interaction.inGuild() || !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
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
    const chosen = interaction.options.getString("watch");
    if (chosen && !WATCH_TYPES.includes(chosen)) {
      throw new Error("Choose what to watch: releases, deployments, tags, commits, issues, pull requests or stars.");
    }
    const settings = {
      branch: normalizeBranch(interaction.options.getString("branch")),
      environment: normalizeEnvironment(interaction.options.getString("environment")),
      channel: interaction.options.getChannel("channel"),
      includePrereleases: interaction.options.getBoolean("prereleases") ?? true,
    };
    if (settings.channel) {
      const problem = checkChannelPermissions(settings.channel, interaction);
      if (problem) {
        throw new Error(problem);
      }
    }
    [settings.pingRoleId, settings.warning] = checkPingRole(interaction.options.getRole("ping_role"), interaction);

    const existing = new Set(store.listRepositorySubscriptions(guildId, repository).map((item) => item.watch));
    if (chosen) {
      const problem = checkWatchSettings([chosen], settings);
      if (problem) {
        throw new Error(problem);
      }
      if (existing.has(chosen)) {
        await interaction.reply({
          content: `**${repository}** already has a **${WATCH_NAMES[chosen]}** watch. Use \`/repo settings\` to change it.`,
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      await addWatches(interaction, repository, [chosen], settings);
      return;
    }

    const available = WATCH_TYPES.filter((watch) => !existing.has(watch));
    if (available.length === 0) {
      await interaction.reply({
        content: `**${repository}** already has every kind of watch. Use \`/repo settings\` to change one.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    const watches = await askForWatches(interaction, repository, available, existing);
    if (!watches) {
      return;
    }
    const problem = checkWatchSettings(watches, settings);
    if (problem) {
      await interaction.editReply({ content: problem, components: [] });
      return;
    }
    await addWatches(interaction, repository, watches, settings);
  }

  /** Shows a menu where several watches can be ticked at once. Returns the chosen ones, or null. */
  async function askForWatches(interaction, repository, available, existing) {
    const customId = `repo-add:${interaction.id}`;
    const response = await interaction.reply({
      content: `What should be announced for **${repository}**? Pick one or more.`
        + (existing.size > 0 ? `\nAlready watching: ${[...existing].map((watch) => WATCH_NAMES[watch]).join(", ")}.` : ""),
      components: [{
        type: 1,
        components: [{
          type: 3,
          custom_id: customId,
          placeholder: "Choose what to watch",
          min_values: 1,
          max_values: available.length,
          options: available.map((watch) => ({
            label: WATCH_LABELS[watch],
            value: watch,
            description: WATCH_DESCRIPTIONS[watch],
          })),
        }],
      }],
      flags: MessageFlags.Ephemeral,
      withResponse: true,
    });
    const message = response?.resource?.message ?? response;
    let selection;
    try {
      selection = await message.awaitMessageComponent({
        filter: (component) => component.customId === customId && component.user.id === interaction.user.id,
        time: 120_000,
      });
    } catch {
      await interaction.editReply({ content: "Nothing was chosen in time, so nothing was added.", components: [] }).catch(() => {});
      return null;
    }
    await selection.update({ content: `Adding ${selection.values.map((watch) => WATCH_NAMES[watch]).join(", ")}…`, components: [] });
    return selection.values;
  }

  async function addWatches(interaction, repository, watches, settings) {
    const guildId = interaction.guildId;
    try {
      await checkRepositoryAllowed(guildId, repository);
    } catch (error) {
      await interaction.editReply({ content: `Couldn't add **${repository}**: ${error.message}`, components: [] });
      return;
    }
    const others = store.listRepositorySubscriptions(guildId, repository).map((item) => item.watch);
    const lines = [];
    const added = [];
    for (const watch of WATCH_TYPES.filter((type) => watches.includes(type))) {
      try {
        const baseline = await createBaseline(clientFor(guildId), {
          repository,
          watch,
          branch: watch === "commits" ? settings.branch : null,
          environment: watch === "deployments" ? settings.environment : null,
        });
        store.addSubscription(guildId, repository, baseline.last_release_id, {
          watch,
          branch: watch === "commits" ? settings.branch : null,
          environment: watch === "deployments" ? settings.environment : null,
          channelId: settings.channel?.id ?? null,
          pingRoleId: settings.pingRoleId,
          includePrereleases: settings.includePrereleases,
          checkpoint: baseline.checkpoint,
          addedBy: interaction.user?.id ?? null,
          dm: watch === "stars",
        });
        added.push(watch);
        lines.push(`Now watching **${repository}** (${describeSubscription(store.getSubscription(guildId, repository, watch))}).`);
      } catch (error) {
        lines.push(`Couldn't add **${WATCH_NAMES[watch]}** for **${repository}**: ${error.message}`);
      }
    }
    if (added.length > 0) {
      lines.push("Existing activity was recorded as the starting point; only new activity will be announced.");
      if (others.length > 0) {
        lines.push(`It also has: ${others.map((other) => WATCH_NAMES[other] ?? other).join(", ")}.`);
      }
      const all = new Set([...added, ...others]);
      if (all.has("releases") && all.has("tags")) {
        lines.push("Note: every release also has a tag, so with both **releases** and **tags** each version is announced twice.");
      }
      if (!settings.channel && !store.getChannel(guildId)) {
        lines.push("No announcement channel is set yet. Use `/channel set` to choose one.");
      }
      if (added.includes("stars")) {
        lines.push("Star milestones are sent to you by DM. Change it with `/repo settings` and `dm`.");
      }
      if (settings.warning) {
        lines.push(settings.warning);
      }
    }
    await interaction.editReply({ content: lines.join("\n"), components: [], allowedMentions: { parse: [] } });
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
    const extra = {
      filter: interaction.options.getString("filter"),
      skip_bots: interaction.options.getBoolean("skip_bots"),
      files_only: interaction.options.getBoolean("files_only"),
      threads: interaction.options.getBoolean("threads"),
      dm: interaction.options.getBoolean("dm"),
      digest: interaction.options.getString("digest"),
      color: interaction.options.getString("color"),
      notes: interaction.options.getString("notes"),
      title: interaction.options.getString("title"),
    };
    const anyChange = branchInput !== null || environmentInput !== null || channel || role || prereleases !== null || reset
      || Object.values(extra).some((value) => value !== null);

    const { subscription, all } = pickWatch(guildId, repository, watchOption);
    if (!subscription) {
      // Several watches and none chosen: show them all, or ask which to change.
      const lines = all.map((item) => `• ${describeSubscription(item)}`);
      await interaction.reply({
        content: anyChange
          ? `**${repository}** has several watches. Choose one with the \`watch\` option:\n${lines.join("\n")}`
          : `**${repository}**:\n${lines.join("\n")}`,
        flags: MessageFlags.Ephemeral,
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
      const problem = checkChannelPermissions(channel, interaction);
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
    for (const [name, watches] of Object.entries(SETTING_WATCHES)) {
      if (extra[name] !== null && !watches.includes(watch)) {
        throw new Error(`\`${name}\` only applies to ${watches.map((item) => `**${WATCH_NAMES[item]}**`).join(", ")} watches.`);
      }
    }
    if (extra.filter !== null) {
      const filter = extra.filter.trim();
      if (/[\u0000-\u001f]/.test(filter)) {
        throw new Error("That isn't a valid filter.");
      }
      changes.filter = filter || null;
    }
    for (const name of ["skip_bots", "files_only", "threads"]) {
      if (extra[name] !== null) {
        changes[name] = extra[name];
      }
    }
    if (extra.dm !== null) {
      changes.dm = extra.dm;
      if (extra.dm) {
        // Direct messages go to whoever turns them on.
        changes.added_by = interaction.user.id;
        notes.push("Announcements for this watch will be sent to you by DM. Keep DMs from server members open, or they can't be delivered.");
      }
    }
    if (extra.threads) {
      const botPermissions = interaction.appPermissions;
      if (botPermissions && !botPermissions.has(PermissionFlagsBits.CreatePublicThreads)) {
        notes.push("Note: I need the **Create Public Threads** permission to open threads.");
      }
    }
    if (extra.digest !== null) {
      changes.digest = extra.digest === "off" ? null : extra.digest;
      changes.last_digest_at = null;
    }
    if (extra.color !== null) {
      changes.color = parseColor(extra.color);
    }
    if (extra.notes !== null) {
      changes.notes = extra.notes === "full" ? null : extra.notes;
    }
    if (extra.title !== null) {
      const title = extra.title.trim();
      if (/[\u0000-\u001f]/.test(title)) {
        throw new Error("That isn't a valid title.");
      }
      changes.title = title || null;
    }
    for (const name of ["filter", "color", "title"]) {
      if (reset === name) {
        if (extra[name] !== null) {
          throw new Error(`Choose either \`${name}\` or \`reset\`, not both.`);
        }
        changes[name] = null;
      }
    }

    const targetChanged = newBranch !== (subscription.branch ?? null)
      || newEnvironment !== (subscription.environment ?? null);
    if (Object.keys(changes).length === 0 && !targetChanged) {
      await interaction.reply({
        content: `**${repository}**: ${describeSubscription(subscription)}`,
        flags: MessageFlags.Ephemeral,
        allowedMentions: { parse: [] },
      });
      return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      if (targetChanged) {
        const baseline = await createBaseline(clientFor(guildId), {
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
      await interaction.reply({ content: error.message, flags: MessageFlags.Ephemeral });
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
      await interaction.reply({ content, flags: MessageFlags.Ephemeral });
      return;
    }

    if (subcommand === "pause" || subcommand === "resume") {
      const paused = subcommand === "pause";
      const watch = interaction.options.getString("watch");
      const rows = store.listRepositorySubscriptions(guildId, repository);
      const targets = watch ? rows.filter((row) => row.watch === watch) : rows;
      if (targets.length === 0) {
        await interaction.reply({
          content: watch
            ? `**${repository}** has no **${WATCH_NAMES[watch] ?? watch}** watch.`
            : `**${repository}** isn't being watched.`,
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      const changing = targets.filter((row) => Boolean(row.paused) !== paused);
      for (const row of changing) {
        store.updateSubscription(guildId, repository, row.watch, { paused });
      }
      const label = (rowsToName) => rowsToName.map((row) => WATCH_NAMES[row.watch] ?? row.watch).join(", ");
      let content;
      if (changing.length === 0) {
        content = paused
          ? `**${label(targets)}** for **${repository}** ${targets.length === 1 ? "is" : "are"} already paused.`
          : `**${label(targets)}** for **${repository}** ${targets.length === 1 ? "is" : "are"} already running.`;
      } else if (paused) {
        content = `Paused **${label(changing)}** for **${repository}**. Nothing is posted until you run \`/repo resume\`. What happens while it's paused is posted on the next check.`;
      } else {
        content = `Resumed **${label(changing)}** for **${repository}**. The next check posts what happened while it was paused.`;
      }
      await interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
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
      await interaction.reply({ content: error.message, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    }
  }

  async function handleChannel(interaction) {
    const guildId = interaction.guildId;
    const subcommand = interaction.options.getSubcommand();
    if (subcommand === "updates") {
      const choice = interaction.options.getString("send_to", true);
      store.setUpdatesSetting(guildId, choice === "default" ? null : choice);
      const messages = {
        default: "Bot updates will go wherever the bot's owner sends them (the server owner's DMs or the announcement channel).",
        dm: "Bot updates will be sent to the server owner's DMs.",
        channel: store.getChannel(guildId)
          ? `Bot updates will be posted in <#${store.getChannel(guildId)}>.`
          : "Bot updates will be posted in the announcement channel once you set one with `/channel set`. Until then they go to the server owner's DMs.",
        off: "Bot updates are turned off for this server.",
      };
      await interaction.reply({ content: `${messages[choice]}\n-# These are rare messages about the bot itself, such as new features. Repository announcements aren't affected.`, flags: MessageFlags.Ephemeral });
      return;
    }
    if (subcommand === "set") {
      const channel = interaction.options.getChannel("channel", true);
      const problem = checkChannelPermissions(channel, interaction);
      if (problem) {
        await interaction.reply({ content: problem, flags: MessageFlags.Ephemeral });
        return;
      }
      store.setChannel(guildId, channel.id);
      const published = channel.type === ChannelType.GuildAnnouncement
        ? " It's an Announcement channel, so posts will also be published to servers that follow it."
        : "";
      await interaction.reply({
        content: `Release announcements will be sent to <#${channel.id}>.${published}`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const channelId = store.getChannel(guildId);
    await interaction.reply({
      content: channelId
        ? `Release announcements are sent to <#${channelId}>.`
        : "No announcement channel is set. Use `/channel set` to choose one.",
      flags: MessageFlags.Ephemeral,
    });
  }

  async function handleAnnounce(interaction) {
    let repository;
    let pingRoleId;
    try {
      repository = normalizeRepository(interaction.options.getString("repository", true));
      [pingRoleId] = checkPingRole(interaction.options.getRole("ping_role"), interaction);
    } catch (error) {
      await interaction.reply({ content: error.message, flags: MessageFlags.Ephemeral });
      return;
    }
    const watch = interaction.options.getString("watch") ?? "releases";
    const version = interaction.options.getString("version")?.trim() || null;
    const requested = version && version.toLowerCase() !== "latest" ? version : null;
    const includePrereleases = interaction.options.getBoolean("prereleases") ?? false;
    if (requested && !["releases", "tags"].includes(watch)) {
      await interaction.reply({ content: "`version` only applies to **Releases** and **Tags**.", flags: MessageFlags.Ephemeral });
      return;
    }

    const subscription = store.getSubscription(interaction.guildId, repository, watch);
    const channelId = subscription?.channel_id || store.getChannel(interaction.guildId);
    if (!channelId) {
      await interaction.reply({
        content: "No announcement channel is set. Use `/channel set` to choose one.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      await checkRepositoryAllowed(interaction.guildId, repository);
      const built = await buildAnnouncement(clientFor(interaction.guildId), repository, watch, {
        requested, includePrereleases, pingRoleId, subscription,
      });
      if (built.error) {
        await interaction.editReply(built.error);
        return;
      }
      const channel = await interaction.client.channels.fetch(channelId);
      if (!channel?.isTextBased() || typeof channel.send !== "function") {
        await interaction.editReply("The announcement channel is unavailable. Use `/channel set` to choose another.");
        return;
      }
      await sendAnnouncement(channel, built.message);
      await interaction.editReply(`Announced **${repository}** ${built.label} in <#${channelId}>.`);
    } catch (error) {
      await interaction.editReply(`Couldn't announce **${repository}**: ${error.message}`);
    }
  }

  async function buildAnnouncement(github, repository, watch, { requested, includePrereleases, pingRoleId, subscription }) {
    const style = subscription ? { color: subscription.color, notes: subscription.notes, title: subscription.title } : null;
    if (watch === "issues") {
      const [issue] = await github.getIssues(repository);
      if (!issue) {
        return { error: `**${repository}** has no issues.` };
      }
      return { message: createIssueMessage(repository, issue, { pingRoleId, style }), label: `issue **#${issue.number}**` };
    }
    if (watch === "pulls") {
      const [pull] = await github.getMergedPulls(repository);
      if (!pull) {
        return { error: `**${repository}** has no recently merged pull requests.` };
      }
      return { message: createPullMessage(repository, pull, { pingRoleId, style }), label: `pull request **#${pull.number}**` };
    }
    if (watch === "stars") {
      const info = await github.getRepository(repository);
      const milestone = starMilestone(info.stargazers_count ?? 0);
      if (!milestone) {
        return { error: `**${repository}** has fewer than 10 stars.` };
      }
      return { message: createStarMessage(repository, milestone, info.stargazers_count), label: `star count` };
    }
    if (watch === "tags") {
      const tags = await github.getTags(repository);
      const tag = requested ? tags.find((item) => item.name === requested) : tags[0];
      if (!tag) {
        return { error: requested ? `**${repository}** has no recent tag called \`${requested}\`.` : `**${repository}** has no tags yet.` };
      }
      return { message: createTagMessage(repository, tag, { pingRoleId, style }), label: `tag **${tag.name}**` };
    }
    if (watch === "commits") {
      const branch = subscription?.branch ?? null;
      const commits = await github.getCommits(repository, branch);
      if (commits.length === 0) {
        return { error: `**${repository}** has no commits${branch ? ` on \`${branch}\`` : ""}.` };
      }
      return {
        message: createCommitsMessage(repository, branch, commits.slice(0, 1), { pingRoleId, style }),
        label: `latest commit \`${commits[0].sha.slice(0, 7)}\``,
      };
    }
    if (watch === "deployments") {
      const environment = subscription?.environment ?? null;
      const deployments = await github.getDeployments(repository, environment);
      for (const deployment of deployments.slice(0, 10)) {
        const [status] = await github.getDeploymentStatuses(repository, deployment.id);
        if (status?.state === "success") {
          return {
            message: createDeploymentMessage(repository, deployment, status, {
              pingRoleId,
              style,
              changes: await getDeploymentChanges(github, repository, deployment, deployments),
            }),
            label: `deployment to **${deployment.environment}**`,
          };
        }
      }
      return { error: `**${repository}** has no recent successful deployments${environment ? ` to \`${environment}\`` : ""}.` };
    }
    const release = requested
      ? await github.getReleaseByTag(repository, requested)
      : await github.getLatestRelease(repository, { includePrereleases });
    if (!release) {
      return {
        error: includePrereleases || requested
          ? `**${repository}** has no releases yet.`
          : `**${repository}** has no stable releases. Set \`prereleases: True\` to include pre-releases.`,
      };
    }
    return { message: createReleaseMessage(repository, release, { pingRoleId, style }), label: `**${release.tag_name || "release"}**` };
  }

  /** /latest: anyone can look up a release; only they see the answer. */
  async function handleLatest(interaction) {
    if (!interaction.inGuild()) {
      await interaction.reply({ content: "This command can only be used in a server.", flags: MessageFlags.Ephemeral });
      return;
    }
    let repository;
    try {
      repository = normalizeRepository(interaction.options.getString("repository", true));
    } catch (error) {
      await interaction.reply({ content: error.message, flags: MessageFlags.Ephemeral });
      return;
    }
    const now = Date.now();
    const last = latestCooldowns.get(interaction.user.id) ?? 0;
    if (now - last < 10_000) {
      await interaction.reply({ content: "Please wait a few seconds before looking up another release.", flags: MessageFlags.Ephemeral });
      return;
    }
    latestCooldowns.set(interaction.user.id, now);
    if (latestCooldowns.size > 5000) {
      latestCooldowns.clear();
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      await checkRepositoryAllowed(interaction.guildId, repository);
      const includePrereleases = interaction.options.getBoolean("prereleases") ?? false;
      const release = await clientFor(interaction.guildId).getLatestRelease(repository, { includePrereleases });
      if (!release) {
        await interaction.editReply(includePrereleases
          ? `**${repository}** has no releases yet.`
          : `**${repository}** has no stable releases. Set \`prereleases: True\` to include pre-releases.`);
        return;
      }
      const message = createReleaseMessage(repository, release);
      await interaction.editReply({ components: message.components, flags: message.flags, allowedMentions: { parse: [] } });
    } catch (error) {
      await interaction.editReply(`Couldn't get the latest release of **${repository}**: ${error.message}`);
    }
  }

  async function handleGitHub(interaction) {
    const subcommand = interaction.options.getSubcommand();
    const connection = store.getGuildGitHub?.(interaction.guildId) ?? null;
    if (subcommand === "status") {
      await interaction.reply({
        content: connection
          ? `This server uses the GitHub connection of **${connection.account ?? "an account"}** (added by <@${connection.connected_by}> ${relativeTime(connection.connected_at)}). Its private repositories that the app was given access to can be watched here.`
          : `This server uses the bot's shared GitHub access (public repositories only).${githubApp ? ` Use ${commandMention("github connect", getCommandIds())} to connect your own.` : ""}`,
        flags: MessageFlags.Ephemeral,
        allowedMentions: { parse: [] },
      });
      return;
    }
    if (subcommand === "disconnect") {
      store.removeGuildGitHub?.(interaction.guildId);
      await interaction.reply({
        content: connection
          ? "Disconnected. This server now uses the bot's shared access, so watches of private repositories will stop working. To remove the app from GitHub too, uninstall it in your GitHub settings under Applications."
          : "This server wasn't connected to GitHub.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (!githubApp) {
      await interaction.reply({ content: "Connecting your own GitHub isn't set up on this bot yet.", flags: MessageFlags.Ephemeral });
      return;
    }
    await interaction.reply({
      content: [
        "Install the GitHub app on the account or organization that owns your repositories, and choose which repositories it may see.",
        "GitHub then asks you to sign in, to confirm you can manage that installation. The link is only for you and works for 15 minutes.",
        connection ? `\nThis replaces the current connection (**${connection.account ?? "an account"}**).` : "",
      ].join("\n"),
      components: [{ type: 1, components: [linkButton("Connect GitHub", githubApp.installUrl(interaction.guildId, interaction.user.id))] }],
      flags: MessageFlags.Ephemeral,
    });
    // Discord lets a reply be edited for 15 minutes, as long as the link works.
    const key = `${interaction.guildId}:${interaction.user.id}`;
    pendingConnects.set(key, { interaction, at: Date.now() });
    setTimeout(() => {
      if (pendingConnects.get(key)?.interaction === interaction) {
        pendingConnects.delete(key);
      }
    }, 15 * 60 * 1000).unref?.();
  }

  /** Updates the /github connect reply after the GitHub page finishes. */
  async function notifyGitHubConnect(guildId, userId, { ok, message }) {
    const key = `${guildId}:${userId}`;
    const pending = pendingConnects.get(key);
    if (!pending) {
      return false;
    }
    if (ok) {
      pendingConnects.delete(key);
    }
    try {
      await pending.interaction.editReply({
        content: ok
          ? `✅ ${message}\nCheck it any time with ${commandMention("github status", getCommandIds())}.`
          : `⚠️ Couldn't connect GitHub: ${message}\nYou can try the button again.`,
        allowedMentions: { parse: [] },
        ...(ok ? { components: [] } : {}),
      });
      return true;
    } catch {
      return false;
    }
  }

  /** /broadcast: the bot's owner writes an update, previews it, and sends it. */
  async function handleBroadcast(interaction) {
    if (!isBotOwner(interaction.user.id) || !broadcaster) {
      await interaction.reply({ content: "Only the bot's owner can use this command.", flags: MessageFlags.Ephemeral });
      return;
    }
    const target = interaction.options.getString("send_to", true);
    const style = interaction.options.getString("style") ?? "text";
    const modalId = `broadcast:${interaction.id}`;
    const input = (id, label, { paragraph = false, required = false, max = 100, placeholder = "" } = {}) => ({
      type: 1,
      components: [{ type: 4, custom_id: id, label, style: paragraph ? 2 : 1, required, max_length: max, placeholder }],
    });
    await interaction.showModal({
      custom_id: modalId,
      title: style === "embed" ? "Send an update (embed)" : "Send an update",
      components: [
        input("title", style === "embed" ? "Title (optional)" : "Heading (optional)", { max: 200, placeholder: "New: issues and pull requests" }),
        input("message", "Message", { paragraph: true, required: true, max: 4000, placeholder: "Markdown works. Mentions never ping anyone." }),
        input("color", "Colour (embed only, optional)", { max: 7, placeholder: "#5865F2" }),
        input("image", "Image link (optional)", { max: 1000, placeholder: "https://…" }),
      ],
    });
    let submission;
    try {
      submission = await interaction.awaitModalSubmit({
        filter: (item) => item.customId === modalId && item.user.id === interaction.user.id,
        time: 15 * 60_000,
      });
    } catch {
      return; // Closed without sending.
    }

    let broadcast;
    try {
      broadcast = normalizeBroadcast({
        style,
        title: submission.fields.getTextInputValue("title"),
        message: submission.fields.getTextInputValue("message"),
        color: submission.fields.getTextInputValue("color"),
        imageUrl: submission.fields.getTextInputValue("image"),
      });
    } catch (error) {
      await submission.reply({ content: `${error.message} Nothing was sent.`, flags: MessageFlags.Ephemeral });
      return;
    }

    const counts = broadcaster.preview(target);
    const summary = [
      `**Ready to send to ${counts.servers} server${counts.servers === 1 ? "" : "s"}.**`,
      `• ${counts.ownerDms} server owner${counts.ownerDms === 1 ? "" : "s"} by DM (one message per person)`,
      `• ${counts.channels} announcement channel${counts.channels === 1 ? "" : "s"}`,
      counts.off ? `• ${counts.off} server${counts.off === 1 ? " has" : "s have"} updates turned off` : null,
      "",
      "The preview is below. Send yourself a test first if you like.",
    ].filter((line) => line !== null).join("\n");
    const buttons = (disabled = false) => [{
      type: 1,
      components: [
        { type: 2, style: 2, label: "Send test to me", custom_id: `${modalId}:test`, disabled },
        { type: 2, style: 1, label: `Send to ${counts.servers} server${counts.servers === 1 ? "" : "s"}`, custom_id: `${modalId}:send`, disabled },
        { type: 2, style: 2, label: "Cancel", custom_id: `${modalId}:cancel`, disabled },
      ],
    }];
    const response = await submission.reply({ content: summary, components: buttons(), flags: MessageFlags.Ephemeral, withResponse: true });
    const message = response?.resource?.message ?? response;
    await submission.followUp({ ...buildBroadcastMessage(broadcast), flags: MessageFlags.Ephemeral });

    const collector = message.createMessageComponentCollector({
      filter: (component) => component.customId.startsWith(`${modalId}:`) && component.user.id === interaction.user.id,
      time: 14 * 60_000,
    });
    collector.on("collect", async (component) => {
      const action = component.customId.split(":").at(-1);
      try {
        if (action === "test") {
          await broadcaster.sendTest(broadcast, [component.user.id]);
          await component.reply({ content: "Sent a test to your DMs.", flags: MessageFlags.Ephemeral });
        } else if (action === "cancel") {
          collector.stop("cancelled");
          await component.update({ content: "Cancelled. Nothing was sent.", components: [] });
        } else if (action === "send") {
          const { total, done } = broadcaster.start(broadcast, { target, by: `/broadcast (${component.user.username})` });
          collector.stop("sent");
          await component.update({ content: `Sending to ${total} server${total === 1 ? "" : "s"}… This message updates when it's done.`, components: [] });
          await done;
          const result = broadcaster.status();
          await submission.editReply({
            content: `Update sent: **${result.sent}** delivered, **${result.failed}** failed, **${result.skipped}** skipped (turned off or the same owner).`
              + (result.errors.length ? `\n-# Failures: ${result.errors.slice(0, 5).join("; ").slice(0, 1500)}` : ""),
            components: [],
          }).catch(() => {});
        }
      } catch (error) {
        const reply = { content: `Couldn't do that: ${error.message}`, flags: MessageFlags.Ephemeral };
        await (component.replied || component.deferred ? component.followUp(reply) : component.reply(reply)).catch(() => {});
      }
    });
    collector.on("end", (_, reason) => {
      if (reason === "time") {
        void submission.editReply({ content: "Timed out. Nothing was sent.", components: [] }).catch(() => {});
      }
    });
  }

  async function handleStatus(interaction) {
    const status = getPollerStatus() ?? {};
    const subscriptions = store.listSubscriptions(interaction.guildId);
    const header = [
      `**Checks:** every ${Math.round(pollIntervalSeconds / 60) || 1} min`
        + (status.webhooks ? " · webhooks on, so posts usually arrive within seconds" : "")
        + (status.lastPollFinishedAt ? ` · last finished ${relativeTime(status.lastPollFinishedAt)}` : " · no check has finished yet")
        + (status.lastPollStartedAt ? ` · next ${relativeTime(status.lastPollStartedAt + pollIntervalSeconds * 1000)}` : ""),
      store.getGuildGitHub?.(interaction.guildId)
        ? `**GitHub:** connected to **${store.getGuildGitHub(interaction.guildId).account ?? "an account"}**`
        : `**GitHub token:** ${hasGithubToken ? "set" : "not set (lower rate limit, public repositories only)"}`,
      `**Server channel:** ${store.getChannel(interaction.guildId) ? `<#${store.getChannel(interaction.guildId)}>` : "not set"}`,
      "",
      "",
    ].join("\n");
    const lines = subscriptions.map((subscription) => {
      const checked = subscription.last_checked_at ? `checked ${relativeTime(subscription.last_checked_at)}` : "not checked yet";
      const state = subscription.paused
        ? "paused"
        : subscription.last_error
          ? `⚠️ ${subscription.last_error.slice(0, 200)}`
          : "✅ OK";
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
    if (interaction.commandName === "broadcast") {
      await handleBroadcast(interaction);
      return;
    }
    if (interaction.commandName === "latest") {
      await handleLatest(interaction);
      return;
    }
    if (!["repo", "channel", "announce", "status", "github"].includes(interaction.commandName)) {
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
    } else if (interaction.commandName === "github") {
      await handleGitHub(interaction);
    } else {
      await handleStatus(interaction);
    }
  }

  handleCommand.notifyGitHubConnect = notifyGitHubConnect;
  return handleCommand;
}

module.exports = { createCommandHandler };

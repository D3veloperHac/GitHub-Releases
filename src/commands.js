const { createReleaseEmbed } = require("./format");
const {
  ChannelType,
  PermissionFlagsBits,
  SlashCommandBuilder,
} = require("discord.js");

const commands = [
  new SlashCommandBuilder()
    .setName("repo")
    .setDescription("Manage repositories monitored for releases")
    .addSubcommand((subcommand) =>
      subcommand
        .setName("add")
        .setDescription("Start monitoring a repository")
        .addStringOption((option) =>
          option
            .setName("repository")
            .setDescription("GitHub repository in owner/name format")
            .setRequired(true)
            .setMaxLength(100),
        ),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName("remove")
        .setDescription("Stop monitoring a repository")
        .addStringOption((option) =>
          option
            .setName("repository")
            .setDescription("GitHub repository in owner/name format")
            .setRequired(true)
            .setMaxLength(100),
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
  new SlashCommandBuilder()
    .setName("announce")
    .setDescription("Post a release announcement now")
    .addStringOption((option) =>
      option
        .setName("repository")
        .setDescription("GitHub repository in owner/name format")
        .setRequired(true)
        .setMaxLength(100),
    )
    .addStringOption((option) =>
      option
        .setName("version")
        .setDescription("Release tag (for example v1.2.0), or \"latest\" (default)")
        .setMaxLength(100),
    ),
];

function normalizeRepository(input) {
  const repository = input.trim();
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\/[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/.test(repository)) {
    throw new Error("Use the format `owner/repository` (for example, `nodejs/node`).");
  }
  return repository;
}

function formatRepositoryPages(repositories) {
  if (repositories.length === 0) {
    return ["No repositories are being monitored. Use `/repo add` to add one."];
  }

  const count = repositories.length;
  const header = `Monitoring ${count} ${count === 1 ? "repository" : "repositories"}:\n`;
  const pages = [];
  let page = header;

  for (const repository of repositories) {
    const line = `• \`${repository}\`\n`;
    if (page.length + line.length > 1800) {
      pages.push(page.trimEnd());
      page = "Continued:\n";
    }
    page += line;
  }
  pages.push(page.trimEnd());
  return pages;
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

async function handleAnnounce(interaction, { store, github }) {
  let repository;
  try {
    repository = normalizeRepository(interaction.options.getString("repository", true));
  } catch (error) {
    await interaction.reply({ content: error.message, ephemeral: true });
    return;
  }
  const requested = interaction.options.getString("version")?.trim() || "latest";

  const channelId = store.getChannel(interaction.guildId);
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
      ? await github.getLatestRelease(repository)
      : await github.getReleaseByTag(repository, requested);
    if (!release) {
      await interaction.editReply(`**${repository}** has no releases yet.`);
      return;
    }

    const channel = await interaction.client.channels.fetch(channelId);
    if (!channel?.isTextBased() || typeof channel.send !== "function") {
      await interaction.editReply("The announcement channel is unavailable. Use `/channel set` to choose another.");
      return;
    }
    await channel.send({
      embeds: [createReleaseEmbed(repository, release)],
      allowedMentions: { parse: [] },
    });
    await interaction.editReply(
      `Announced **${repository} ${release.tag_name || "release"}** in <#${channelId}>.`,
    );
  } catch (error) {
    await interaction.editReply(`Couldn't announce **${repository}**: ${error.message}`);
  }
}

function createCommandHandler({ store, github }) {
  return async function handleCommand(interaction) {
    if (!["repo", "channel", "announce"].includes(interaction.commandName)) {
      return;
    }
    if (!await ensureManager(interaction)) {
      return;
    }

    const guildId = interaction.guildId;

    if (interaction.commandName === "announce") {
      await handleAnnounce(interaction, { store, github });
      return;
    }

    const subcommand = interaction.options.getSubcommand();

    if (interaction.commandName === "repo") {
      if (subcommand === "add") {
        let repository;
        try {
          repository = normalizeRepository(interaction.options.getString("repository", true));
        } catch (error) {
          await interaction.reply({ content: error.message, ephemeral: true });
          return;
        }

        await interaction.deferReply({ ephemeral: true });
        try {
          const latest = await github.getLatestRelease(repository);
          const added = store.addSubscription(guildId, repository, latest?.id ?? null);
          await interaction.editReply(added
            ? `Now monitoring **${repository}**. Existing releases were recorded as the starting point; future releases will be announced.`
            : `**${repository}** is already being monitored.`);
        } catch (error) {
          await interaction.editReply(`Couldn't add **${repository}**: ${error.message}`);
        }
        return;
      }

      if (subcommand === "remove") {
        let repository;
        try {
          repository = normalizeRepository(interaction.options.getString("repository", true));
        } catch (error) {
          await interaction.reply({ content: error.message, ephemeral: true });
          return;
        }
        const removed = store.removeSubscription(guildId, repository);
        await interaction.reply({
          content: removed
            ? `Stopped monitoring **${repository}**.`
            : `**${repository}** wasn't being monitored.`,
          ephemeral: true,
        });
        return;
      }

      const repositories = store.listSubscriptions(guildId).map((row) => row.repository);
      const pages = formatRepositoryPages(repositories);
      await interaction.reply({ content: pages[0], ephemeral: true });
      for (const page of pages.slice(1)) {
        await interaction.followUp({ content: page, ephemeral: true });
      }
      return;
    }

    if (subcommand === "set") {
      const channel = interaction.options.getChannel("channel", true);
      const permissions = channel.permissionsFor(interaction.client.user);
      const requiredPermissions = [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.EmbedLinks,
      ];
      if (!permissions?.has(requiredPermissions)) {
        await interaction.reply({
          content: "I need **View Channel**, **Send Messages**, and **Embed Links** permissions there.",
          ephemeral: true,
        });
        return;
      }
      store.setChannel(guildId, channel.id);
      await interaction.reply({
        content: `Release announcements will be sent to <#${channel.id}>.`,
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
  };
}

module.exports = {
  commands,
  createCommandHandler,
  formatRepositoryPages,
  normalizeRepository,
};

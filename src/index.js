const { addTimestamps, tracing } = require("./logging");
addTimestamps();

const {
  Client,
  Events,
  ActivityType,
  GatewayIntentBits,
  MessageFlags,
  REST,
} = require("discord.js");
const config = require("./config");
const { openDatabase, createStore } = require("./database");
const { createGitHubClient } = require("./github");
const { BOT_SUMMARY, COMMAND_HELP, buildWelcomeMessage, commands, createCommandHandler, inviteUrl } = require("./commands");
const { sendWelcome } = require("./welcome");
const { serverLabel } = require("./serverLabel");

/** Different repositories watched across all servers (names are case-insensitive). */
function countRepositories(subscriptions) {
  return new Set(subscriptions.map((subscription) => subscription.repository.toLowerCase())).size;
}
const { createPoller } = require("./poller");

const SOURCE_URL = "https://github.com/D3veloperHac/github-releases";
const { syncCommands } = require("./commandSync");
const { createBotListClient } = require("./botList");
const { startWebServer } = require("./webServer");
const { createGitHubApp } = require("./githubApp");

async function main() {
  const db = openDatabase(config.databasePath);
  const store = createStore(db);
  const github = createGitHubClient(config.githubToken);
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  let poller = null;
  let commandIds = {};
  const privateServers = new Set(config.privateRepositoryServers);
  const githubApp = createGitHubApp(config.githubApp);
  // A server with its own GitHub connection uses it for everything, so it
  // only sees what its installation was given (including its private repos).
  const githubFor = (guildId) => {
    const connection = githubApp ? store.getGuildGitHub(guildId) : null;
    return connection ? githubApp.clientFor(connection.installation_id) : null;
  };
  const canUsePrivateRepositories = (guildId) => privateServers.has(guildId) || Boolean(githubFor(guildId));
  const handleCommand = createCommandHandler({
    store,
    github,
    getPollerStatus: () => poller?.status() ?? null,
    getCommandIds: () => commandIds,
    clientId: config.discordClientId,
    supportServerUrl: config.supportServerUrl,
    pollIntervalSeconds: config.pollIntervalSeconds,
    hasGithubToken: Boolean(config.githubToken),
    canUsePrivateRepositories,
    githubFor,
    githubApp,
  });
  let pollTimer = null;
  let webServer = null;
  const startedAt = Date.now();
  let shutdownStarted = false;

  const rest = new REST({ version: "10" }).setToken(config.discordToken);

  if (tracing()) {
    // Discord gateway and REST details (heartbeats, rate limits, reconnects).
    client.on(Events.Debug, (message) => console.trace(`Discord: ${message}`));
    client.on(Events.Warn, (message) => console.warn(`Discord: ${message}`));
    client.rest.on("rateLimited", (info) => console.trace(`Discord rate limit: ${info.method} ${info.route}, retry in ${info.timeToReset} ms`));
    client.rest.on("response", (request, response) => console.trace(`Discord ${request.method} ${request.route} → ${response.status}`));
    process.on("warning", (warning) => console.trace(`Node warning: ${warning.name}: ${warning.message}`));
  }

  client.on(Events.InteractionCreate, (interaction) => {
    console.trace(`Interaction: ${interaction.isAutocomplete() ? "autocomplete" : interaction.isChatInputCommand?.() ? "command" : "component"}`
      + ` /${[interaction.commandName, interaction.options?.getSubcommand?.(false)].filter(Boolean).join(" ")}`
      + ` by ${interaction.user?.username ?? "?"} (${interaction.user?.id}) in ${interaction.guild ? `server "${serverLabel(interaction.guild.name, interaction.guildId)}"` : "a DM"}`);
    if (interaction.isAutocomplete()) {
      void handleCommand(interaction).catch((error) => {
        console.error(`Autocomplete failed: ${error.message}`);
      });
      return;
    }
    if (!interaction.isChatInputCommand()) {
      return;
    }
    void handleCommand(interaction).then(updatePresence, (error) => {
      console.error(`Command failed: ${error.message}`);
      const response = { content: "Something went wrong while handling that command.", flags: MessageFlags.Ephemeral };
      if (interaction.deferred || interaction.replied) {
        void interaction.followUp(response).catch((replyError) => {
          console.error(`Couldn't send command error response: ${replyError.message}`);
        });
      } else {
        void interaction.reply(response).catch((replyError) => {
          console.error(`Couldn't send command error response: ${replyError.message}`);
        });
      }
    });
  });

  // Status: "Watching 12 repos", when SHOW_STATUS=true. Only sent when the number changes.
  let shownRepositoryCount = null;
  function updatePresence() {
    if (!config.showStatus || !client.isReady()) {
      return;
    }
    let count;
    try {
      count = countRepositories(store.listAllSubscriptions());
    } catch (error) {
      console.error(`Couldn't update the status: ${error.message}`);
      return;
    }
    if (count === shownRepositoryCount) {
      return;
    }
    shownRepositoryCount = count;
    client.user.setPresence({
      activities: [{ type: ActivityType.Watching, name: `${count} repo${count === 1 ? "" : "s"}` }],
      status: "online",
    });
  }

  client.on(Events.GuildCreate, (guild) => {
    void sendWelcome(guild, buildWelcomeMessage(commandIds, { supportServerUrl: config.supportServerUrl }))
      .catch((error) => console.error(`Couldn't welcome server "${serverLabel(guild.name, guild.id)}": ${error.message}`));
  });

  // Delete a server's data when the bot is removed from it. An unavailable
  // guild means a Discord outage, not a removal, so it's kept.
  client.on(Events.GuildDelete, (guild) => {
    if (!guild.available) {
      return;
    }
    try {
      store.removeGuild(guild.id);
      updatePresence();
      console.info(`Removed from server "${serverLabel(guild.name, guild.id)}", its settings were deleted`);
    } catch (error) {
      console.error(`Couldn't delete data for server "${serverLabel(guild.name, guild.id)}": ${error.message}`);
    }
  });

  client.once(Events.ClientReady, async (readyClient) => {
    console.info(`Logged in as ${readyClient.user.tag}.`);
    console.info(config.githubToken
      ? "GitHub token: set (5,000 requests an hour)."
      : "GitHub token: NOT set. GitHub allows only 60 requests an hour; set GITHUB_TOKEN to avoid rate limits.");
    if (config.githubToken) {
      console.info(config.privateRepositoryServers.length
        ? `Private repositories: allowed in ${config.privateRepositoryServers.length} server(s) (PRIVATE_REPO_SERVERS); other servers can only watch public ones.`
        : "Private repositories: off (only public repositories can be watched). Set PRIVATE_REPO_SERVERS to allow them in your own servers.");
    }
    if (config.dashboardPassword && config.dashboardPassword.length < 16) {
      console.warn("DASHBOARD_PASSWORD is short. Use at least 16 random characters.");
    }

    // Clean up servers the bot was removed from while it was offline.
    const currentGuildIds = new Set(readyClient.guilds.cache.keys());
    for (const guildId of store.listGuildIds()) {
      if (!currentGuildIds.has(guildId)) {
        store.removeGuild(guildId);
        console.info(`Removed from server "${guildId}" while offline, its settings were deleted`);
      }
    }
    try {
      commandIds = await syncCommands({
        rest,
        clientId: config.discordClientId,
        guildId: config.discordGuildId,
        guildIds: [...readyClient.guilds.cache.keys()],
        guildNames: new Map(readyClient.guilds.cache.map((guild) => [guild.id, guild.name])),
        commands,
      });
    } catch (error) {
      console.error(`Couldn't register slash commands: ${error.message}`);
      await shutdown(1);
      return;
    }

    const botList = createBotListClient({ token: config.discordBotListToken, botId: config.discordClientId });
    void botList.postCommands(commands);
    void botList.postStats(readyClient.guilds.cache.size);
    if (config.discordBotListToken) {
      setInterval(() => void botList.postStats(readyClient.guilds.cache.size), 30 * 60 * 1000).unref();
    }

    if ((config.voteWebhookSecret || config.dashboardPassword || config.publicPage || githubApp) && !webServer) {
      const connectGitHub = async (query, target) => {
          if (query.get("setup_action") === "request") {
            return { ok: false, message: "An organization owner has to approve the installation first. Once they have, run /github connect again." };
          }
          if (!target) {
            return { ok: false, message: "This link has expired or isn't valid. Run /github connect in your server again." };
          }
          const installationId = query.get("installation_id");
          const code = query.get("code");
          if (!/^\d{1,20}$/.test(installationId ?? "") || !code) {
            return { ok: false, message: "GitHub didn't send the installation details. Make sure \"Request user authorization (OAuth) during installation\" is on in the app's settings, then try again." };
          }
          const guild = readyClient.guilds.cache.get(target.guildId);
          if (!guild) {
            return { ok: false, message: "The bot isn't in that server anymore." };
          }
          const { account } = await githubApp.verifyInstaller(code, installationId);
          githubApp.forget(installationId);
          store.setGuildGitHub(target.guildId, { installationId: Number(installationId), account, connectedBy: target.userId });
          console.info(`Server "${serverLabel(guild.name, guild.id)}" connected GitHub`);
          return { ok: true, account, message: `Connected ${account ?? "your GitHub"} to ${guild.name}. You can close this page and go back to Discord.` };
        };
      webServer = startWebServer({
        githubSetupPath: githubApp?.callbackPath ?? null,
        onGitHubSetup: githubApp ? async (query) => {
          const target = githubApp.verifyState(query.get("state"));
          const result = await connectGitHub(query, target).catch((error) => ({ ok: false, message: error.message }));
          if (target) {
            void handleCommand.notifyGitHubConnect(target.guildId, target.userId, {
              ok: result.ok,
              message: result.ok ? `Connected **${result.account ?? "your GitHub"}** to this server. You can now watch its private repositories with /repo add.` : result.message,
            });
          }
          return result;
        } : null,
        port: config.webPort,
        voteSecret: config.voteWebhookSecret,
        dashboardPassword: config.dashboardPassword,
        getPublicData: config.publicPage ? () => ({
          botName: readyClient.user.username,
          avatarUrl: readyClient.user.displayAvatarURL({ size: 256 }),
          summary: BOT_SUMMARY,
          servers: readyClient.guilds.cache.size,
          repositories: countRepositories(store.listAllSubscriptions()),
          uptimeMs: Date.now() - startedAt,
          lastCheckAt: poller?.status().lastPollFinishedAt ?? null,
          pollIntervalMs: config.pollIntervalSeconds * 1000,
          commands: COMMAND_HELP,
          inviteUrl: inviteUrl(config.discordClientId),
          supportUrl: config.supportServerUrl,
          voteUrl: config.discordBotListToken || config.voteWebhookSecret ? `https://discordbotlist.com/bots/${readyClient.user.id}/upvote` : null,
          sourceUrl: SOURCE_URL,
          termsUrl: `${SOURCE_URL}/blob/main/TERMS.md`,
          privacyUrl: `${SOURCE_URL}/blob/main/PRIVACY.md`,
        }) : null,
        getDashboardData: () => ({
          botName: readyClient.user.username,
          servers: readyClient.guilds.cache.size,
          uptimeMs: Date.now() - startedAt,
          lastCheckAt: poller?.status().lastPollFinishedAt ?? null,
          watches: store.listAllSubscriptions().map((subscription) => ({
            repository: subscription.repository,
            watch: subscription.watch,
            server: readyClient.guilds.cache.get(subscription.guild_id)?.name ?? subscription.guild_id,
            error: subscription.last_error,
            checkedAt: subscription.last_checked_at,
          })),
        }),
        onVote: async (vote) => {
          console.info(`Vote from ${vote.username ?? vote.id} on discordbotlist.com.`);
          if (!config.voteChannelId) return;
          const channel = await readyClient.channels.fetch(config.voteChannelId);
          await channel.send({
            content: `Thanks <@${vote.id}> for voting for ${readyClient.user.username} on discordbotlist.com! 💙\nVote too: https://discordbotlist.com/bots/${readyClient.user.id}/upvote`,
            allowedMentions: { users: [vote.id] },
          });
        },
      });
    }

    poller = createPoller({ client, store, github, canUsePrivateRepositories, githubFor });
    updatePresence();
    void poller.poll();
    pollTimer = setInterval(() => void poller.poll().then(updatePresence), config.pollIntervalSeconds * 1000);
    pollTimer.unref();
  });

  async function shutdown(exitCode = 0) {
    if (shutdownStarted) {
      return;
    }
    shutdownStarted = true;
    if (pollTimer) {
      clearInterval(pollTimer);
    }
    webServer?.close();
    await poller?.stop();
    client.destroy();
    store.close();
    process.exitCode = exitCode;
  }

  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());

  await client.login(config.discordToken);
}

main().catch((error) => {
  console.error(`Bot startup failed: ${error.message}`);
  process.exitCode = 1;
});

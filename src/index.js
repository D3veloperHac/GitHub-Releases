const { addTimestamps, tracing } = require("./logging");
addTimestamps();

const {
  Client,
  Events,
  ActivityType,
  GatewayIntentBits,
  UserFlags,
  MessageFlags,
  REST,
} = require("discord.js");
const config = require("./config");
const { openDatabase, createStore } = require("./db");
const { createGitHubClient } = require("./github/client");
const { BOT_SUMMARY, COMMAND_HELP, buildWelcomeMessage, commands, ownerCommands, createCommandHandler, createRepositoryGuard, inviteUrl } = require("./bot/commands");
const { createBroadcaster, normalizeBroadcast } = require("./bot/broadcast");
const { sendWelcome } = require("./bot/welcome");
const { serverLabel } = require("./bot/serverLabel");

/** Different repositories watched across all servers (names are case-insensitive). */
function countRepositories(subscriptions) {
  return new Set(subscriptions.map((subscription) => subscription.repository.toLowerCase())).size;
}
const { createPoller } = require("./bot/poller");

const SOURCE_URL = "https://github.com/D3veloperHac/github-releases";
const { syncCommands } = require("./bot/commandSync");
const { createBotListClient } = require("./bot/botList");
const { startWebServer } = require("./http");
const { createGitHubApp } = require("./github/app");
const { createDashboard } = require("./admin");
const { createDashboardSource } = require("./admin/source");
const { createSite } = require("./site");
const { createPanel } = require("./dashboard");
const { createPanelService } = require("./dashboard/service");
const { createDiscordOAuth } = require("./dashboard/oauth");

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
  // The bot's owners: BOT_OWNER_IDS, plus the application's owner (filled in once logged in).
  const botOwners = new Set(config.botOwnerIds);
  const isBotOwner = (userId) => botOwners.has(userId);
  const broadcaster = createBroadcaster({ client, store });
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
    isBotOwner,
    broadcaster,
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
    store.addEvent("joined", { guildId: guild.id });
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
      store.addEvent("left", { guildId: guild.id, detail: guild.name });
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
    if (config.githubWebhookSecret && config.githubWebhookSecret.length < 16) {
      console.warn("GITHUB_WEBHOOK_SECRET is short. Use at least 16 random characters.");
    }
    if (config.dashboardPassword && config.dashboardPassword.length < 16) {
      console.warn("DASHBOARD_PASSWORD is short. Use at least 16 random characters.");
    }
    if (config.discordClientSecret && !config.githubApp.publicUrl) {
      console.warn("DISCORD_CLIENT_SECRET is set but PUBLIC_URL isn't, so the dashboard is off. Set PUBLIC_URL to the bot's web address.");
    }

    try {
      const application = await readyClient.application.fetch();
      const owner = application.owner;
      // A team-owned app has members; a personal app has one owner.
      for (const id of owner?.members ? [...owner.members.keys()] : [owner?.id]) {
        if (id) botOwners.add(id);
      }
    } catch (error) {
      console.warn(`Couldn't look up the application's owner: ${error.message}`);
    }
    if (botOwners.size === 0) {
      console.warn("No bot owner is known, so /broadcast is unavailable. Set BOT_OWNER_IDS to your Discord user ID.");
    } else if (!config.ownerGuildId) {
      console.info("Set OWNER_GUILD_ID to your server's ID to get /broadcast there. Updates can also be sent from the dashboard.");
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
        ownerGuildId: config.ownerGuildId,
        ownerCommands,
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

    const panelEnabled = Boolean(config.discordClientSecret && config.githubApp.publicUrl);
    poller = createPoller({
      client,
      store,
      github,
      canUsePrivateRepositories,
      githubFor,
      webhooks: Boolean(config.githubWebhookSecret),
    });
    if ((config.voteWebhookSecret || config.dashboardPassword || config.publicPage || githubApp || panelEnabled || config.githubWebhookSecret) && !webServer) {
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
        store.addEvent("github", { guildId: guild.id, detail: account });
        return { ok: true, account, message: `Connected ${account ?? "your GitHub"} to ${guild.name}.` };
      };
      const submitUpdate = async (values, { action, confirmed }) => {
        const update = normalizeBroadcast({
          style: values.style,
          title: values.title,
          message: values.message,
          color: values.color,
          imageUrl: values.image,
        });
        if (action === "test") {
          if (botOwners.size === 0) {
            throw new Error("No bot owner is known. Set BOT_OWNER_IDS to your Discord user ID.");
          }
          const sent = await broadcaster.sendTest(update, [...botOwners]);
          return `Sent a test to ${sent === 1 ? "your" : `${sent} owners'`} DMs. Check Discord, then send it for real.`;
        }
        if (action === "send") {
          if (!confirmed) {
            throw new Error("Tick \"I'm sure\" to send it to every server.");
          }
          const { total } = broadcaster.start(update, { target: values.send_to === "channel" ? "channel" : "dm", by: "the dashboard" });
          return `Sending to ${total} servers (about ${Math.max(1, Math.ceil(total * 1.2 / 60))} min). Refresh this page to see progress.`;
        }
        throw new Error("Choose \"Send test\" or \"Send to all servers\".");
      };
      // What the dashboard and the public site show, read from Discord and the database.
      const source = createDashboardSource({
        client: readyClient,
        store,
        github,
        getPoller: () => poller,
        broadcaster,
        botOwners,
        config,
        startedAt,
      });
      const dashboard = config.dashboardPassword ? createDashboard({
        password: config.dashboardPassword,
        submitUpdate,
        publicUrl: config.githubApp.publicUrl,
        source,
      }) : null;
      const avatarUrl = readyClient.user.displayAvatarURL({ size: 256, extension: "png" });
      const verified = await readyClient.users.fetch(readyClient.user.id, { force: true }).then((user) => Boolean(user.flags?.has(UserFlags.VerifiedBot)), () => false);
      const voteUrl = config.discordBotListToken || config.voteWebhookSecret ? `https://discordbotlist.com/bots/${readyClient.user.id}/upvote` : null;
      // The dashboard where server managers sign in with Discord and set the bot up.
      const panel = panelEnabled ? createPanel({
        oauth: createDiscordOAuth({
          clientId: config.discordClientId,
          clientSecret: config.discordClientSecret,
          redirectUri: `${config.githubApp.publicUrl}/dashboard/callback`,
        }),
        service: createPanelService({
          client: readyClient,
          store,
          guard: createRepositoryGuard({ github, githubFor, canUsePrivateRepositories }),
          githubApp,
          clientId: config.discordClientId,
        }),
        brand: () => ({
          verified,
          botName: readyClient.user.username,
          avatarUrl,
          inviteUrl: inviteUrl(config.discordClientId),
          supportUrl: config.supportServerUrl,
          voteUrl,
          sourceUrl: SOURCE_URL,
        }),
        publicUrl: config.githubApp.publicUrl,
        store,
      }) : null;
      const site = config.publicPage ? createSite({
        // Public numbers and links only: never server names, repositories or IDs.
        getData: () => {
          const summary = source.summary();
          return {
            botName: readyClient.user.username,
            avatarUrl,
            summary: BOT_SUMMARY,
            servers: summary.servers,
            repositories: summary.repositories,
            announcements7d: summary.announcements7d,
            pollIntervalMs: summary.pollIntervalMs,
            uptimeMs: summary.uptimeMs,
            days: source.activityByDay(14),
            commands: COMMAND_HELP,
            verified,
            inviteUrl: inviteUrl(config.discordClientId),
            supportUrl: config.supportServerUrl,
            voteUrl,
            sourceUrl: SOURCE_URL,
            publicUrl: config.githubApp.publicUrl,
            dashboardUrl: panel ? "/dashboard" : null,
            webhooks: Boolean(config.githubWebhookSecret),
            status: {
              online: summary.online,
              ping: summary.ping,
              uptimeMs: summary.uptimeMs,
              lastCheckAt: summary.lastCheckAt,
              nextCheckAt: summary.nextCheckAt,
              checking: summary.checking,
              pollIntervalMs: summary.pollIntervalMs,
              webhooks: Boolean(config.githubWebhookSecret),
              lastWebhookAt: summary.lastWebhookAt,
              watches: summary.watches,
              failing: summary.failing,
              announcements24h: summary.announcements24h,
              announcements7d: summary.announcements7d,
            },
          };
        },
        signedIn: (request) => Boolean(panel?.hasSession(request)),
      }) : null;
      webServer = startWebServer({
        dashboard,
        panel,
        site,
        brand: { botName: readyClient.user.username, avatarUrl },
        githubSetupPath: githubApp?.callbackPath ?? null,
        onGitHubSetup: githubApp ? async (query) => {
          const target = githubApp.verifyState(query.get("state"));
          const result = await connectGitHub(query, target).catch((error) => ({ ok: false, message: error.message }));
          if (target?.fromDashboard && panel) {
            result.link = { href: `/dashboard/servers/${target.guildId}`, label: "Back to the dashboard" };
          }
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
        githubWebhook: config.githubWebhookSecret ? {
          secret: config.githubWebhookSecret,
          onDelivery: ({ repository, watches }) => poller.notify(repository, watches),
        } : null,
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

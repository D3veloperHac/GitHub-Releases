const {
  Client,
  Events,
  GatewayIntentBits,
  REST,
  Routes,
} = require("discord.js");
const config = require("./config");
const { openDatabase, createStore } = require("./database");
const { createGitHubClient } = require("./github");
const { buildBotDescription, commands, createCommandHandler } = require("./commands");
const { createPoller } = require("./poller");

async function main() {
  const db = openDatabase(config.databasePath);
  const store = createStore(db);
  const github = createGitHubClient(config.githubToken);
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  let poller = null;
  let commandIds = {};
  const handleCommand = createCommandHandler({
    store,
    github,
    getPollerStatus: () => poller?.status() ?? null,
    getCommandIds: () => commandIds,
    pollIntervalSeconds: config.pollIntervalSeconds,
    hasGithubToken: Boolean(config.githubToken),
  });
  let pollTimer = null;
  let shutdownStarted = false;

  const commandRoute = config.discordGuildId
    ? Routes.applicationGuildCommands(config.discordClientId, config.discordGuildId)
    : Routes.applicationCommands(config.discordClientId);
  const rest = new REST({ version: "10" }).setToken(config.discordToken);

  client.on(Events.InteractionCreate, (interaction) => {
    if (interaction.isAutocomplete()) {
      void handleCommand(interaction).catch((error) => {
        console.error(`Autocomplete failed: ${error.message}`);
      });
      return;
    }
    if (!interaction.isChatInputCommand()) {
      return;
    }
    void handleCommand(interaction).catch((error) => {
      console.error(`Command failed: ${error.message}`);
      const response = { content: "Something went wrong while handling that command.", ephemeral: true };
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

  client.once(Events.ClientReady, async (readyClient) => {
    console.info(`Logged in as ${readyClient.user.tag}.`);
    try {
      const registered = await rest.put(commandRoute, { body: commands.map((command) => command.toJSON()) });
      commandIds = Object.fromEntries(registered.map((command) => [command.name, command.id]));
      console.info(`Registered slash commands${config.discordGuildId ? " for the configured server" : ""}.`);
      if (config.discordGuildId) {
        // Remove any global copies so commands don't show up twice in this server.
        await rest.put(Routes.applicationCommands(config.discordClientId), { body: [] });
        console.info("Cleared global slash commands to avoid duplicates.");
      } else {
        // Remove server-only copies left over from running with DISCORD_GUILD_ID.
        const guildIds = [...readyClient.guilds.cache.keys()];
        for (const guildId of guildIds) {
          try {
            await rest.put(Routes.applicationGuildCommands(config.discordClientId, guildId), { body: [] });
          } catch (error) {
            console.error(`Couldn't clear server commands in ${guildId}: ${error.message}`);
          }
        }
        console.info(`Cleared server-only slash commands in ${guildIds.length} server(s) to avoid duplicates.`);
      }
    } catch (error) {
      console.error(`Couldn't register slash commands: ${error.message}`);
      await shutdown(1);
      return;
    }

    console.info([
      "Bot description with clickable commands (paste it into the Discord Developer Portal,",
      "General Information > Description):",
      "----",
      buildBotDescription(commandIds),
      "----",
    ].join("\n"));

    poller = createPoller({ client, store, github });
    void poller.poll();
    pollTimer = setInterval(() => void poller.poll(), config.pollIntervalSeconds * 1000);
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

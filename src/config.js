require("dotenv").config();

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function positiveInteger(name, fallback, minimum, maximum) {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") {
    return fallback;
  }

  const value = Number(raw);
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new Error(`${name} must be an integer between ${minimum} and ${maximum}.`);
  }
  return value;
}

function optionalDiscordInvite(name) {
  const value = process.env[name]?.trim();
  if (!value) {
    return null;
  }
  if (!/^https:\/\/(discord\.gg|(www\.)?discord\.com\/invite)\/[A-Za-z0-9-]+\/?$/.test(value)) {
    throw new Error(`${name} must be a Discord invite link, such as https://discord.gg/abc123.`);
  }
  return value;
}

function discordIdList(name) {
  const ids = (process.env[name] ?? "").split(",").map((id) => id.trim()).filter(Boolean);
  for (const id of ids) {
    if (!/^\d{15,22}$/.test(id)) {
      throw new Error(`${name} must be a comma-separated list of server IDs.`);
    }
  }
  return ids;
}

module.exports = {
  discordToken: required("DISCORD_TOKEN"),
  discordClientId: required("DISCORD_CLIENT_ID"),
  discordGuildId: process.env.DISCORD_GUILD_ID?.trim() || null,
  // Servers allowed to watch private repositories the GitHub token can see.
  privateRepositoryServers: discordIdList("PRIVATE_REPO_SERVERS"),
  // Show "Watching N repos" as the bot's status. Off unless set to true.
  showStatus: process.env.SHOW_STATUS?.trim().toLowerCase() === "true",
  githubToken: process.env.GITHUB_TOKEN?.trim() || null,
  pollIntervalSeconds: positiveInteger("POLL_INTERVAL_SECONDS", 300, 60, 86400),
  supportServerUrl: optionalDiscordInvite("SUPPORT_SERVER_URL"),
  discordBotListToken: process.env.DISCORDBOTLIST_TOKEN?.trim() || null,
  voteWebhookSecret: process.env.DISCORDBOTLIST_WEBHOOK_SECRET?.trim() || null,
  // The public page is on by default when the host gives the bot a port.
  publicPage: process.env.PUBLIC_PAGE?.trim().toLowerCase() !== "false"
    && Boolean(process.env.WEB_PORT?.trim() || process.env.SERVER_PORT?.trim()),
  dashboardPassword: process.env.DASHBOARD_PASSWORD?.trim() || null,
  webPort: positiveInteger("WEB_PORT", positiveInteger("VOTE_WEBHOOK_PORT", Number(process.env.SERVER_PORT) || 3000, 1, 65535), 1, 65535),
  voteChannelId: process.env.VOTE_CHANNEL_ID?.trim() || null,
  databasePath: process.env.DATABASE_PATH?.trim() || "./data/releases.db",
};

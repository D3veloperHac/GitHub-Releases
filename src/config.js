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

function discordIdList(name, what = "server IDs") {
  const ids = (process.env[name] ?? "").split(",").map((id) => id.trim()).filter(Boolean);
  for (const id of ids) {
    if (!/^\d{15,22}$/.test(id)) {
      throw new Error(`${name} must be a comma-separated list of ${what}.`);
    }
  }
  return ids;
}

/**
 * The GitHub App's private key: PEM text (newlines may be written as \n),
 * base64 of the PEM, or a path to the .pem file.
 */
function privateKey() {
  const path = process.env.GITHUB_APP_PRIVATE_KEY_PATH?.trim();
  if (path) {
    return require("node:fs").readFileSync(path, "utf8");
  }
  const raw = process.env.GITHUB_APP_PRIVATE_KEY?.trim();
  if (!raw) {
    return null;
  }
  if (raw.includes("BEGIN")) {
    return raw.replace(/\\n/g, "\n");
  }
  return Buffer.from(raw, "base64").toString("utf8");
}

function publicUrl() {
  const value = process.env.PUBLIC_URL?.trim().replace(/\/+$/, "");
  if (!value) {
    return null;
  }
  if (!/^https?:\/\/[^\s/]+(\/[^\s]*)?$/.test(value)) {
    throw new Error("PUBLIC_URL must be a web address such as https://bot.example.com.");
  }
  return value;
}

module.exports = {
  // Optional GitHub App, so each server can connect its own GitHub.
  githubApp: {
    appId: process.env.GITHUB_APP_ID?.trim() || null,
    slug: process.env.GITHUB_APP_SLUG?.trim() || null,
    privateKey: privateKey(),
    clientId: process.env.GITHUB_APP_CLIENT_ID?.trim() || null,
    clientSecret: process.env.GITHUB_APP_CLIENT_SECRET?.trim() || null,
    publicUrl: publicUrl(),
  },
  discordToken: required("DISCORD_TOKEN"),
  discordClientId: required("DISCORD_CLIENT_ID"),
  discordGuildId: process.env.DISCORD_GUILD_ID?.trim() || null,
  // Servers allowed to watch private repositories the GitHub token can see.
  privateRepositoryServers: discordIdList("PRIVATE_REPO_SERVERS"),
  // Discord user IDs allowed to send bot updates (/broadcast and the dashboard).
  // The application's owner in the Developer Portal is always allowed too.
  botOwnerIds: discordIdList("BOT_OWNER_IDS", "user IDs"),
  // The server where owner-only commands such as /broadcast appear.
  ownerGuildId: discordIdList("OWNER_GUILD_ID")[0] ?? null,
  // Show "Watching N repos" as the bot's status. Off unless set to true.
  showStatus: process.env.SHOW_STATUS?.trim().toLowerCase() === "true",
  githubToken: process.env.GITHUB_TOKEN?.trim() || null,
  // Shared secret for POST /github/webhook (GitHub's X-Hub-Signature-256).
  githubWebhookSecret: process.env.GITHUB_WEBHOOK_SECRET?.trim() || null,
  pollIntervalSeconds: positiveInteger("POLL_INTERVAL_SECONDS", 300, 60, 86400),
  supportServerUrl: optionalDiscordInvite("SUPPORT_SERVER_URL"),
  discordBotListToken: process.env.DISCORDBOTLIST_TOKEN?.trim() || null,
  voteWebhookSecret: process.env.DISCORDBOTLIST_WEBHOOK_SECRET?.trim() || null,
  // The public page is on by default when the host gives the bot a port.
  publicPage: process.env.PUBLIC_PAGE?.trim().toLowerCase() !== "false"
    && Boolean(process.env.WEB_PORT?.trim() || process.env.SERVER_PORT?.trim()),
  dashboardPassword: process.env.DASHBOARD_PASSWORD?.trim() || null,
  // The application's OAuth2 client secret (Developer Portal → OAuth2). With
  // PUBLIC_URL, turns on the dashboard where server managers sign in with Discord.
  discordClientSecret: process.env.DISCORD_CLIENT_SECRET?.trim() || null,
  webPort: positiveInteger("WEB_PORT", positiveInteger("VOTE_WEBHOOK_PORT", Number(process.env.SERVER_PORT) || 3000, 1, 65535), 1, 65535),
  voteChannelId: process.env.VOTE_CHANNEL_ID?.trim() || null,
  databasePath: process.env.DATABASE_PATH?.trim() || "./data/releases.db",
};

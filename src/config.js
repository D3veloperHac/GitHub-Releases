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

module.exports = {
  discordToken: required("DISCORD_TOKEN"),
  discordClientId: required("DISCORD_CLIENT_ID"),
  discordGuildId: process.env.DISCORD_GUILD_ID?.trim() || null,
  githubToken: process.env.GITHUB_TOKEN?.trim() || null,
  pollIntervalSeconds: positiveInteger("POLL_INTERVAL_SECONDS", 300, 60, 86400),
  supportServerUrl: optionalDiscordInvite("SUPPORT_SERVER_URL"),
  discordBotListToken: process.env.DISCORDBOTLIST_TOKEN?.trim() || null,
  databasePath: process.env.DATABASE_PATH?.trim() || "./data/releases.db",
};

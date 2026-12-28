const { serverLabel } = require("./serverLabel");
const { ChannelType, PermissionFlagsBits } = require("discord.js");

const RECENT_JOIN_MS = 10 * 60 * 1000;
const NEEDED = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages];

/**
 * Where to post the welcome: the server's system channel (where Discord posts
 * join messages), else the first text channel everyone can see. Only channels
 * the bot may post in are used. Returns null when there's none.
 */
function pickWelcomeChannel(guild) {
  const me = guild.members?.me;
  if (!me) {
    return null;
  }
  const canPost = (channel) => channel?.type === ChannelType.GuildText
    && channel.permissionsFor(me)?.has(NEEDED);
  if (canPost(guild.systemChannel)) {
    return guild.systemChannel;
  }
  const everyone = guild.roles?.everyone;
  return [...guild.channels.cache.values()]
    .filter((channel) => canPost(channel) && (!everyone || channel.permissionsFor(everyone)?.has(PermissionFlagsBits.ViewChannel)))
    .sort((a, b) => (a.rawPosition ?? 0) - (b.rawPosition ?? 0))[0] ?? null;
}

/**
 * Posts a short introduction when the bot is added to a server. Falls back to
 * a DM to the server owner when no channel can be used. Never pings anyone.
 */
async function sendWelcome(guild, message, { log = console, now = Date.now() } = {}) {
  // Discord can also report a server again after an outage; only greet new ones.
  if (guild.joinedTimestamp && now - guild.joinedTimestamp > RECENT_JOIN_MS) {
    return null;
  }
  const payload = { ...message, allowedMentions: { parse: [] } };
  const channel = pickWelcomeChannel(guild);
  if (channel) {
    try {
      await channel.send(payload);
      log.info(`Added to server "${serverLabel(guild.name, guild.id)}", welcome posted`);
      return "channel";
    } catch (error) {
      (log.warn ?? log.info)(`Couldn't post a welcome in server "${serverLabel(guild.name, guild.id)}": ${error.message}`);
    }
  }
  try {
    const owner = await guild.fetchOwner();
    await owner.send(payload);
    log.info(`Added to server "${serverLabel(guild.name, guild.id)}", welcome sent to the owner by DM`);
    return "dm";
  } catch (error) {
    (log.warn ?? log.info)(`Added to server "${serverLabel(guild.name, guild.id)}", couldn't send a welcome (${error.message})`);
    return null;
  }
}

module.exports = { pickWelcomeChannel, sendWelcome };

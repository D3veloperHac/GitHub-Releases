const { PermissionFlagsBits } = require("discord.js");
const { serverLabel } = require("./serverLabel");

// Bot updates from the bot's owner, sent to every server: to the server
// owner's DMs or to the server's announcement channel. Each server can
// change where they go, or turn them off, with /channel updates.

const TARGETS = ["dm", "channel"];
const STYLES = ["text", "embed"];
const DEFAULT_COLOR = 0x5865f2;
const MAX_TEXT = 2000;
const MAX_EMBED_DESCRIPTION = 4096;
const MAX_TITLE = 256;
const FOOTER = "GitHub Releases update · Server managers can change or turn these off with /channel updates";
// Pause between messages, so a broadcast doesn't look like spam to Discord.
const SEND_DELAY_MS = 1200;

function parseHexColor(input) {
  const value = String(input ?? "").trim().replace(/^#/, "");
  if (!value) {
    return null;
  }
  if (!/^[0-9a-f]{6}$/i.test(value)) {
    throw new Error("The colour must be a hex colour such as #5865F2.");
  }
  return Number.parseInt(value, 16);
}

/**
 * Checks and tidies what was typed. Returns { style, title, message, color,
 * imageUrl } or throws with a message to show.
 */
function normalizeBroadcast({ style = "text", title = "", message = "", color = "", imageUrl = "" } = {}) {
  const result = {
    style: STYLES.includes(style) ? style : "text",
    title: String(title ?? "").trim(),
    message: String(message ?? "").replace(/\r\n/g, "\n").trim(),
    color: parseHexColor(color),
    imageUrl: String(imageUrl ?? "").trim() || null,
  };
  if (!result.message) {
    throw new Error("Write a message.");
  }
  if (result.imageUrl && (!/^https:\/\/\S+$/.test(result.imageUrl) || result.imageUrl.length > 1000)) {
    throw new Error("The image must be an https:// link.");
  }
  if (result.style === "text") {
    const room = MAX_TEXT - FOOTER.length - 4 - (result.title ? result.title.length + 5 : 0);
    if (result.message.length > room) {
      throw new Error(`A text message can be at most ${room} characters here. Use an embed for longer messages (up to 4,000).`);
    }
  } else {
    if (result.title.length > MAX_TITLE) {
      throw new Error(`The title can be at most ${MAX_TITLE} characters.`);
    }
    if (result.message.length > MAX_EMBED_DESCRIPTION) {
      throw new Error(`An embed message can be at most ${MAX_EMBED_DESCRIPTION} characters.`);
    }
  }
  return result;
}

/** The Discord message for a broadcast. Mentions never ping anyone. */
function buildBroadcastMessage(broadcast) {
  const allowedMentions = { parse: [] };
  if (broadcast.style === "embed") {
    return {
      embeds: [{
        title: broadcast.title || undefined,
        description: broadcast.message,
        color: broadcast.color ?? DEFAULT_COLOR,
        image: broadcast.imageUrl ? { url: broadcast.imageUrl } : undefined,
        footer: { text: FOOTER },
        timestamp: new Date().toISOString(),
      }],
      allowedMentions,
    };
  }
  const parts = [];
  if (broadcast.title) {
    parts.push(`## ${broadcast.title}`);
  }
  parts.push(broadcast.message);
  if (broadcast.imageUrl) {
    parts.push(broadcast.imageUrl);
  }
  parts.push(`-# ${FOOTER}`);
  return { content: parts.join("\n").slice(0, MAX_TEXT), allowedMentions };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createBroadcaster({ client, store, logger = console, delayMs = SEND_DELAY_MS }) {
  let current = null;
  let last = null;

  /** Where each server's copy goes, for a broadcast whose default target is `target`. */
  function plan(target) {
    const items = [];
    for (const guild of client.guilds.cache.values()) {
      const choice = store.getUpdatesSetting?.(guild.id) ?? target;
      if (choice === "off") {
        items.push({ guild, kind: "off" });
      } else if (choice === "channel" && store.getChannel(guild.id)) {
        items.push({ guild, kind: "channel", channelId: store.getChannel(guild.id) });
      } else {
        items.push({ guild, kind: "dm" });
      }
    }
    return items;
  }

  /** How many servers would get it, and how. */
  function preview(target) {
    const items = plan(target);
    const owners = new Set(items.filter((item) => item.kind === "dm").map((item) => item.guild.ownerId));
    return {
      servers: items.length,
      channels: items.filter((item) => item.kind === "channel").length,
      ownerDms: owners.size,
      off: items.filter((item) => item.kind === "off").length,
    };
  }

  async function sendToOwner(guild, payload, dmSent) {
    const ownerId = guild.ownerId;
    if (!ownerId) {
      throw new Error("server owner unknown");
    }
    if (dmSent.has(ownerId)) {
      return "duplicate"; // This owner already got it for another server.
    }
    dmSent.add(ownerId);
    const user = await client.users.fetch(ownerId);
    await user.send(payload);
    return "dm";
  }

  async function sendToChannel(item, payload) {
    const channel = await client.channels.fetch(item.channelId).catch(() => null);
    const permissions = channel?.permissionsFor?.(client.user);
    if (!channel?.isTextBased?.() || typeof channel.send !== "function"
      || (permissions && !permissions.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks]))) {
      return null;
    }
    await channel.send(payload);
    return "channel";
  }

  async function run(state, broadcast) {
    const payload = buildBroadcastMessage(broadcast);
    const dmSent = new Set();
    for (const item of state.items) {
      if (item.kind === "off") {
        state.skipped += 1;
        continue;
      }
      try {
        let result = item.kind === "channel" ? await sendToChannel(item, payload).catch(() => null) : null;
        if (!result) {
          // No usable channel: the owner gets it by DM instead.
          result = await sendToOwner(item.guild, payload, dmSent);
        }
        if (result === "duplicate") {
          state.skipped += 1;
          continue;
        }
        state.sent += 1;
        logger.trace?.(`Update sent to server "${serverLabel(item.guild.name, item.guild.id)}" (${result})`);
      } catch (error) {
        state.failed += 1;
        state.errors.push(`${serverLabel(item.guild.name, item.guild.id)}: ${error.message}`.slice(0, 200));
        if (state.errors.length > 20) {
          state.errors.shift();
        }
      }
      await sleep(delayMs);
    }
  }

  return {
    preview,
    status() {
      const state = current ?? last;
      return state ? { ...state, items: undefined, running: Boolean(current) } : null;
    },
    /** Sends a copy to the given users only, to check how it looks. */
    async sendTest(broadcast, userIds) {
      const payload = buildBroadcastMessage(broadcast);
      let sent = 0;
      for (const id of new Set(userIds)) {
        const user = await client.users.fetch(id);
        await user.send(payload);
        sent += 1;
      }
      return sent;
    },
    /**
     * Starts sending to every server in the background. Returns the number of
     * servers, or throws when another broadcast is still running.
     */
    start(broadcast, { target = "dm", by = "unknown" } = {}) {
      if (current) {
        throw new Error("An update is still being sent. Wait until it has finished.");
      }
      if (!TARGETS.includes(target)) {
        throw new Error("Choose where to send it: owners' DMs or announcement channels.");
      }
      const state = {
        target,
        by,
        style: broadcast.style,
        title: broadcast.title,
        startedAt: Date.now(),
        finishedAt: null,
        total: 0,
        sent: 0,
        failed: 0,
        skipped: 0,
        errors: [],
        items: plan(target),
      };
      state.total = state.items.length;
      current = state;
      logger.info(`Sending an update to ${state.total} servers (${target === "dm" ? "owners' DMs" : "announcement channels"}), started by ${by}`);
      const done = run(state, broadcast)
        .catch((error) => logger.error(`Sending the update failed: ${error.message}`))
        .finally(() => {
          state.finishedAt = Date.now();
          state.items = null;
          try {
            store.addBroadcast?.({ ...state, excerpt: broadcast.message.slice(0, 160) });
            store.addEvent?.("broadcast", { detail: `${state.sent} of ${state.total} delivered` });
          } catch (error) {
            logger.error(`Couldn't save the update to the history: ${error.message}`);
          }
          last = state;
          current = null;
          logger.info(`Update sent: ${state.sent} delivered, ${state.failed} failed, ${state.skipped} skipped`);
        });
      return { total: state.total, done };
    },
  };
}

module.exports = {
  createBroadcaster,
  buildBroadcastMessage,
  normalizeBroadcast,
  parseHexColor,
  FOOTER,
  TARGETS,
};

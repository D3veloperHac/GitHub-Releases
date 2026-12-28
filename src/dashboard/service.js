// What the dashboard reads and changes for one server. Every action first
// asks Discord (through the bot) whether the signed-in person has Manage
// Server there, and uses the same checks as the slash commands.
const { ChannelType, PermissionFlagsBits } = require("discord.js");
const {
  checkChannelPermissions,
  checkPingRole,
  inviteUrl,
  normalizeBranch,
  normalizeEnvironment,
  normalizeRepository,
  parseColor,
  SETTING_WATCHES,
  WATCH_NAMES,
  WATCH_TYPES,
} = require("../bot/commands");
const { createBaseline } = require("../bot/poller");
const { serverLabel } = require("../bot/serverLabel");

class PanelError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const MANAGE_BITS = PermissionFlagsBits.ManageGuild | PermissionFlagsBits.Administrator;
const POSTABLE = new Set([ChannelType.GuildText, ChannelType.GuildAnnouncement]);
const BOT_CHANNEL_PERMISSIONS = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks];
const UPDATE_CHOICES = ["default", "dm", "channel", "off"];
const MEMBER_TTL_MS = 60_000;
const WRITES_PER_MINUTE = 30;
const ID = /^\d{15,22}$/;

/** Whether Discord's server list says this person can manage the server. */
function canManage(guild) {
  return guild.owner || (BigInt(guild.permissions ?? 0) & MANAGE_BITS) !== 0n;
}

function guildIconUrl(id, icon, size = 128) {
  return icon ? `https://cdn.discordapp.com/icons/${id}/${icon}.${icon.startsWith("a_") ? "gif" : "png"}?size=${size}` : null;
}

function colorHex(value) {
  return Number.isInteger(value) && value > 0 ? `#${value.toString(16).padStart(6, "0")}` : null;
}

/** Which settings a kind of watch has, as the slash commands allow them. */
function settingsFor(watch) {
  const has = (name) => SETTING_WATCHES[name].includes(watch);
  return {
    branch: watch === "commits",
    environment: watch === "deployments",
    prereleases: watch === "releases",
    filter: has("filter"),
    skip_bots: has("skip_bots"),
    files_only: has("files_only"),
    digest: has("digest"),
    notes: has("notes"),
    title: has("title"),
  };
}

/** Text from a form field, or null. Refuses control characters, like the commands do. */
function cleanText(value, what, maxLength) {
  const text = String(value ?? "").trim();
  if (/[\u0000-\u001f\u007f]/.test(text)) {
    throw new PanelError(`That isn't a valid ${what}.`);
  }
  if (text.length > maxLength) {
    throw new PanelError(`The ${what} can be at most ${maxLength} characters.`);
  }
  return text || null;
}

function listWords(items) {
  return items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

function createPanelService({ client, store, guard, githubApp = null, clientId, log = console }) {
  const checkedAt = new Map(); // "guildId:userId" → when that member was last fetched
  const writes = new Map(); // userId → recent change times

  async function fetchMember(guild, userId, force) {
    const key = `${guild.id}:${userId}`;
    const cached = guild.members.cache.get(userId);
    if (!force && cached && Date.now() - (checkedAt.get(key) ?? 0) < MEMBER_TTL_MS) {
      return cached;
    }
    try {
      // The bot doesn't get member updates, so roles are fetched fresh.
      const member = await guild.members.fetch({ user: userId, force: true });
      if (checkedAt.size > 5000) checkedAt.clear();
      checkedAt.set(key, Date.now());
      return member;
    } catch (error) {
      if (error?.status === 404 || error?.code === 10007 || error?.code === 10013) {
        return null;
      }
      log.warn?.(`Dashboard: couldn't check a member in server "${serverLabel(guild.name, guild.id)}": ${error.message}`);
      throw new PanelError("Couldn't check your permissions with Discord. Try again in a moment.", 503);
    }
  }

  /**
   * The server, the signed-in member and the bot's member, once Discord
   * confirms the person has Manage Server. `force` re-checks right now
   * (used for every change).
   */
  async function access(guildId, userId, { force = false } = {}) {
    const guild = ID.test(String(guildId)) ? client.guilds.cache.get(guildId) : null;
    if (!guild || guild.available === false) {
      throw new PanelError("This server wasn't found, or the bot isn't in it.", 404);
    }
    const member = await fetchMember(guild, userId, force);
    if (!member || !member.permissions.has(PermissionFlagsBits.ManageGuild)) {
      throw new PanelError("You need the Manage Server permission in this server to change the bot's settings.", 403);
    }
    const me = guild.members.me ?? await guild.members.fetchMe?.().catch(() => null) ?? null;
    return { guild, member, me, userId };
  }

  // What checkChannelPermissions and checkPingRole read from a slash command.
  function asInteraction(a) {
    return {
      guildId: a.guild.id,
      member: a.member,
      memberPermissions: a.member.permissions,
      appPermissions: a.me?.permissions ?? null,
      client: { user: a.me ?? client.user },
    };
  }

  function canSee(a, channel) {
    return Boolean(channel?.permissionsFor?.(a.member)?.has(PermissionFlagsBits.ViewChannel));
  }

  function channelInfo(a, id) {
    if (!id) return null;
    const channel = a.guild.channels.cache.get(id);
    if (!channel) return { id, name: null, missing: true };
    if (!canSee(a, channel)) return { id, name: null, hidden: true };
    return { id, name: channel.name };
  }

  function roleInfo(a, id) {
    if (!id) return null;
    const role = a.guild.roles.cache.get(id);
    return role ? { id, name: role.name, color: colorHex(role.color) } : { id, name: null, missing: true };
  }

  /** Text and announcement channels the person can see, in Discord's order. */
  function channels(a) {
    const order = (channel) => [channel.parent?.rawPosition ?? -1, channel.rawPosition ?? channel.position ?? 0];
    return [...a.guild.channels.cache.values()]
      .filter((channel) => POSTABLE.has(channel.type) && canSee(a, channel))
      .sort((x, y) => {
        const [xp, xr] = order(x);
        const [yp, yr] = order(y);
        return xp - yp || xr - yr;
      })
      .map((channel) => ({
        id: channel.id,
        name: channel.name,
        category: channel.parent?.name ?? null,
        announcement: channel.type === ChannelType.GuildAnnouncement,
        youCanPost: Boolean(channel.permissionsFor(a.member)?.has(PermissionFlagsBits.SendMessages)),
        botCanPost: Boolean(a.me && channel.permissionsFor(a.me)?.has(BOT_CHANNEL_PERMISSIONS)),
      }));
  }

  /** Roles that can be pinged: not @everyone and not managed by an integration. */
  function roles(a) {
    const canPingAll = a.member.permissions.has(PermissionFlagsBits.MentionEveryone);
    return [...a.guild.roles.cache.values()]
      .filter((role) => role.id !== a.guild.id && !role.managed)
      .sort((x, y) => y.position - x.position)
      .map((role) => ({
        id: role.id,
        name: role.name,
        color: colorHex(role.color),
        mentionable: role.mentionable,
        usable: role.mentionable || canPingAll,
      }));
  }

  function pickChannel(a, value) {
    const id = String(value ?? "").trim();
    if (!id) return null;
    const channel = ID.test(id) ? a.guild.channels.cache.get(id) : null;
    // Channels the person can't see get the same answer as ones that don't exist.
    if (!channel || !POSTABLE.has(channel.type) || !canSee(a, channel)) {
      throw new PanelError("Choose a channel from the list.");
    }
    const problem = checkChannelPermissions(channel, asInteraction(a));
    if (problem) {
      throw new PanelError(readable(a, problem));
    }
    return channel;
  }

  function pickRole(a, value) {
    const id = String(value ?? "").trim();
    if (!id) return [null, null];
    const role = ID.test(id) ? a.guild.roles.cache.get(id) : null;
    if (!role) {
      throw new PanelError("Choose a role from the list.");
    }
    try {
      return checkPingRole(role, asInteraction(a));
    } catch (error) {
      throw new PanelError(error.message);
    }
  }

  /** Discord mentions in a message, as names for the web page. */
  function readable(a, text) {
    return String(text)
      .replace(/<#(\d+)>/g, (_, id) => `#${a.guild.channels.cache.get(id)?.name ?? "deleted-channel"}`)
      .replace(/<@&(\d+)>/g, (_, id) => `@${a.guild.roles.cache.get(id)?.name ?? "deleted-role"}`);
  }

  function recipient(a, userId) {
    if (!userId) return null;
    if (userId === a.userId) return "you";
    const user = client.users.cache.get(userId);
    return user ? (user.globalName ?? user.username) : "the person who turned it on";
  }

  /** A watch, ready for the page: names instead of IDs. */
  function describe(a, subscription) {
    const watch = subscription.watch ?? "releases";
    let target = null;
    if (watch === "commits") target = subscription.branch ? `${subscription.branch} branch` : "default branch";
    if (watch === "deployments") target = subscription.environment ? `${subscription.environment} only` : "all environments";
    const flags = [];
    if (watch === "releases" && subscription.include_prereleases === false) flags.push("No pre-releases");
    if (subscription.filter) flags.push(`Filter: ${subscription.filter}`);
    if (subscription.skip_bots) flags.push("Skips bots");
    if (subscription.files_only) flags.push("Only with files");
    if (subscription.threads) flags.push("Threads");
    if (subscription.digest) flags.push(`${subscription.digest === "daily" ? "Daily" : "Weekly"} digest`);
    if (subscription.notes && subscription.notes !== "full") flags.push(subscription.notes === "short" ? "Short notes" : "Notes hidden");
    if (subscription.title) flags.push("Custom title");
    return {
      id: subscription.id,
      repository: subscription.repository,
      watch,
      name: WATCH_NAMES[watch] ?? watch,
      target,
      channel: channelInfo(a, subscription.channel_id),
      role: roleInfo(a, subscription.ping_role_id),
      dmTo: subscription.dm ? recipient(a, subscription.added_by) : null,
      color: colorHex(subscription.color),
      flags,
      paused: Boolean(subscription.paused),
      lastCheckedAt: subscription.last_checked_at ?? null,
      error: subscription.last_error ?? null,
    };
  }

  function ownWatch(a, watchId) {
    const id = Number(watchId);
    const subscription = Number.isSafeInteger(id) && id > 0 ? store.getSubscriptionById(id) : null;
    // A watch of another server is "not found" too.
    if (!subscription || subscription.guild_id !== a.guild.id) {
      throw new PanelError("That watch wasn't found. It may have been removed.", 404);
    }
    return subscription;
  }

  function basics(a) {
    return { id: a.guild.id, name: a.guild.name, iconUrl: guildIconUrl(a.guild.id, a.guild.icon) };
  }

  function startChange(a) {
    const now = Date.now();
    const recent = (writes.get(a.userId) ?? []).filter((at) => now - at < 60_000);
    if (recent.length >= WRITES_PER_MINUTE) {
      throw new PanelError("You're making changes very quickly. Wait a minute and try again.", 429);
    }
    recent.push(now);
    if (writes.size > 5000) writes.clear();
    writes.set(a.userId, recent);
  }

  function logChange(a, what) {
    log.info(`Dashboard: ${what} in server "${serverLabel(a.guild.name, a.guild.id)}"`);
  }

  return {
    access,
    settingsFor,

    /** The servers to list for someone: the ones they can manage, the bot's first. */
    servers(userGuilds) {
      return userGuilds.filter(canManage).map((entry) => {
        const guild = client.guilds.cache.get(entry.id);
        const subscriptions = guild ? store.listSubscriptions(entry.id) : [];
        return {
          id: entry.id,
          name: guild?.name ?? entry.name,
          iconUrl: guildIconUrl(entry.id, guild?.icon ?? entry.icon),
          botIn: Boolean(guild),
          owner: entry.owner,
          repositories: new Set(subscriptions.map((item) => item.repository.toLowerCase())).size,
          watches: subscriptions.length,
          failing: subscriptions.filter((item) => item.last_error).length,
          inviteUrl: guild ? null : inviteUrl(clientId, { guildId: entry.id }),
        };
      }).sort((x, y) => Number(y.botIn) - Number(x.botIn) || x.name.localeCompare(y.name));
    },

    /** Everything on a server's page. */
    server(a) {
      const groups = new Map();
      for (const subscription of store.listSubscriptions(a.guild.id)) {
        const key = subscription.repository.toLowerCase();
        if (!groups.has(key)) groups.set(key, { repository: subscription.repository, watches: [] });
        groups.get(key).watches.push(describe(a, subscription));
      }
      const connection = store.getGuildGitHub?.(a.guild.id) ?? null;
      const repositories = [...groups.values()];
      const watches = repositories.flatMap((group) => group.watches);
      return {
        ...basics(a),
        channels: channels(a),
        roles: roles(a),
        channel: channelInfo(a, store.getChannel(a.guild.id)),
        updates: store.getUpdatesSetting(a.guild.id) ?? "default",
        github: {
          available: Boolean(githubApp),
          connected: Boolean(connection),
          account: connection?.account ?? null,
          connectedAt: connection?.connected_at ?? null,
          connectedBy: connection ? recipient(a, connection.connected_by) : null,
        },
        repositories,
        counts: { repositories: repositories.length, watches: watches.length, failing: watches.filter((watch) => watch.error).length },
        botMissing: !a.me,
      };
    },

    /** One watch's settings page. */
    watch(a, watchId) {
      const subscription = ownWatch(a, watchId);
      return {
        server: basics(a),
        channels: channels(a),
        roles: roles(a),
        serverChannel: channelInfo(a, store.getChannel(a.guild.id)),
        subscription,
        described: describe(a, subscription),
        applies: settingsFor(subscription.watch),
        siblings: store.listRepositorySubscriptions(a.guild.id, subscription.repository).map((item) => ({ id: item.id, watch: item.watch, name: WATCH_NAMES[item.watch] ?? item.watch })),
      };
    },

    setChannel(a, value) {
      startChange(a);
      const channel = pickChannel(a, value);
      if (!channel) {
        throw new PanelError("Choose a channel.");
      }
      store.setChannel(a.guild.id, channel.id);
      logChange(a, "announcement channel changed");
      return `Announcements will be posted in **#${channel.name}**.${channel.type === ChannelType.GuildAnnouncement ? " It's an Announcement channel, so posts are also published to servers that follow it." : ""}`;
    },

    setUpdates(a, value) {
      startChange(a);
      if (!UPDATE_CHOICES.includes(value)) {
        throw new PanelError("Choose where bot updates should go.");
      }
      store.setUpdatesSetting(a.guild.id, value === "default" ? null : value);
      logChange(a, "bot updates setting changed");
      return {
        default: "Bot updates will go wherever the bot's owner sends them.",
        dm: "Bot updates will be sent to the server owner's DMs.",
        channel: store.getChannel(a.guild.id)
          ? "Bot updates will be posted in the announcement channel."
          : "Bot updates will be posted in the announcement channel once you choose one. Until then they go to the server owner's DMs.",
        off: "Bot updates are turned off for this server.",
      }[value];
    },

    /** Adds one or more watches for a repository, like /repo add. */
    async addWatches(a, form) {
      startChange(a);
      let repository;
      try {
        repository = normalizeRepository(String(form.get("repository") ?? "").replace(/^https:\/\/github\.com\//i, "").replace(/\/+$/, "").replace(/\.git$/i, ""));
      } catch {
        throw new PanelError("Enter the repository as owner/name, for example nodejs/node.");
      }
      const chosen = WATCH_TYPES.filter((watch) => form.getAll("watch").includes(watch));
      if (chosen.length === 0) {
        throw new PanelError("Tick at least one thing to announce.");
      }
      let branch = null;
      let environment = null;
      try {
        branch = chosen.includes("commits") ? normalizeBranch(form.get("branch")) : null;
        environment = chosen.includes("deployments") ? normalizeEnvironment(form.get("environment")) : null;
      } catch (error) {
        throw new PanelError(error.message);
      }
      const channel = pickChannel(a, form.get("channel"));
      const [pingRoleId, warning] = pickRole(a, form.get("ping_role"));
      const includePrereleases = form.get("prereleases") === "on";

      const existing = new Set(store.listRepositorySubscriptions(a.guild.id, repository).map((item) => item.watch));
      const toAdd = chosen.filter((watch) => !existing.has(watch));
      const already = chosen.filter((watch) => existing.has(watch));
      if (toAdd.length === 0) {
        throw new PanelError(`**${repository}** already has ${listWords(already.map((watch) => WATCH_NAMES[watch]))}. Change ${already.length === 1 ? "it" : "them"} with Edit.`);
      }
      try {
        await guard.checkRepositoryAllowed(a.guild.id, repository);
      } catch (error) {
        throw new PanelError(error.message);
      }
      const added = [];
      const failed = [];
      for (const watch of toAdd) {
        try {
          const baseline = await createBaseline(guard.clientFor(a.guild.id), {
            repository,
            watch,
            branch: watch === "commits" ? branch : null,
            environment: watch === "deployments" ? environment : null,
          });
          store.addSubscription(a.guild.id, repository, baseline.last_release_id, {
            watch,
            branch: watch === "commits" ? branch : null,
            environment: watch === "deployments" ? environment : null,
            channelId: channel?.id ?? null,
            pingRoleId,
            includePrereleases,
            checkpoint: baseline.checkpoint,
            addedBy: a.userId,
            dm: watch === "stars",
          });
          added.push(watch);
        } catch (error) {
          failed.push(`Couldn't add ${WATCH_NAMES[watch]}: ${error.message}`);
        }
      }
      if (added.length === 0) {
        throw new PanelError(failed.join(" "));
      }
      logChange(a, `${added.length} ${added.length === 1 ? "watch" : "watches"} added`);
      const all = new Set([...existing, ...added]);
      const lines = [
        `Now watching **${repository}** for ${listWords(added.map((watch) => WATCH_NAMES[watch]))}. Only new activity from now on is announced.`,
        ...failed,
      ];
      if (already.length) lines.push(`It already had ${listWords(already.map((watch) => WATCH_NAMES[watch]))}.`);
      if (all.has("releases") && all.has("tags")) lines.push("Every release also has a tag, so with both releases and tags each version is announced twice.");
      if (!channel && !store.getChannel(a.guild.id) && added.some((watch) => watch !== "stars")) lines.push("Choose an announcement channel, or nothing can be posted.");
      if (added.includes("stars")) lines.push("Star milestones are sent to you by DM.");
      if (warning) lines.push(readable(a, warning));
      return lines.join(" ");
    },

    /** Saves a watch's settings form, like /repo settings. */
    async updateWatch(a, watchId, form) {
      startChange(a);
      const subscription = ownWatch(a, watchId);
      const applies = settingsFor(subscription.watch);
      const changes = {};
      const notes = [];
      const flag = (name) => form.get(name) === "on";

      const channelValue = String(form.get("channel") ?? "").trim() || null;
      if (channelValue !== (subscription.channel_id ?? null)) {
        changes.channel_id = channelValue ? pickChannel(a, channelValue).id : null;
      }
      const roleValue = String(form.get("ping_role") ?? "").trim() || null;
      if (roleValue !== (subscription.ping_role_id ?? null)) {
        const [roleId, warning] = pickRole(a, roleValue);
        changes.ping_role_id = roleId;
        if (warning) notes.push(readable(a, warning));
      }
      if (flag("threads") !== Boolean(subscription.threads)) {
        changes.threads = flag("threads");
        if (changes.threads && a.me && !a.me.permissions.has(PermissionFlagsBits.CreatePublicThreads)) {
          notes.push("The bot needs the **Create Public Threads** permission to open threads.");
        }
      }
      if (flag("dm") !== Boolean(subscription.dm)) {
        changes.dm = flag("dm");
        if (changes.dm) {
          // Direct messages go to whoever turns them on.
          changes.added_by = a.userId;
          notes.push("Announcements for this watch will be sent to you by DM. Keep DMs from server members open, or they can't be delivered.");
        }
      }
      if (applies.prereleases && flag("prereleases") !== (subscription.include_prereleases !== false)) {
        changes.include_prereleases = flag("prereleases");
      }
      for (const name of ["skip_bots", "files_only"]) {
        if (applies[name] && flag(name) !== Boolean(subscription[name])) {
          changes[name] = flag(name);
        }
      }
      if (applies.filter) {
        const filter = cleanText(form.get("filter"), "filter", 200);
        if (filter !== (subscription.filter ?? null)) changes.filter = filter;
      }
      if (applies.title) {
        const title = cleanText(form.get("title"), "title", 150);
        if (title !== (subscription.title ?? null)) changes.title = title;
      }
      if (applies.digest) {
        const digest = ["daily", "weekly"].includes(form.get("digest")) ? form.get("digest") : null;
        if (digest !== (subscription.digest ?? null)) {
          changes.digest = digest;
          changes.last_digest_at = null;
        }
      }
      if (applies.notes) {
        const notesValue = ["short", "hidden"].includes(form.get("notes")) ? form.get("notes") : null;
        const current = subscription.notes && subscription.notes !== "full" ? subscription.notes : null;
        if (notesValue !== current) changes.notes = notesValue;
      }
      const colorInput = String(form.get("color") ?? "").trim();
      let color = null;
      if (colorInput) {
        try {
          color = parseColor(colorInput);
        } catch {
          throw new PanelError("The colour must be a hex colour such as #5865F2.");
        }
      }
      if (color !== (Number.isInteger(subscription.color) ? subscription.color : null)) {
        changes.color = color;
      }

      let branch = subscription.branch ?? null;
      let environment = subscription.environment ?? null;
      try {
        if (applies.branch) branch = normalizeBranch(form.get("branch"));
        if (applies.environment) environment = normalizeEnvironment(form.get("environment"));
      } catch (error) {
        throw new PanelError(error.message);
      }
      const targetChanged = branch !== (subscription.branch ?? null) || environment !== (subscription.environment ?? null);
      if (Object.keys(changes).length === 0 && !targetChanged) {
        return "Nothing changed.";
      }
      if (targetChanged) {
        let baseline;
        try {
          baseline = await createBaseline(guard.clientFor(a.guild.id), { repository: subscription.repository, watch: subscription.watch, branch, environment });
        } catch (error) {
          throw new PanelError(error.message);
        }
        Object.assign(changes, { branch, environment, ...baseline });
        notes.push("What's watched changed, so the current state was recorded as the new starting point.");
      }
      // The form may have been open while someone else removed the watch.
      ownWatch(a, subscription.id);
      store.updateSubscriptionById(subscription.id, changes);
      logChange(a, "watch settings changed");
      return [`Saved the **${WATCH_NAMES[subscription.watch]}** settings for **${subscription.repository}**.`, ...notes].join(" ");
    },

    removeWatch(a, watchId) {
      startChange(a);
      const subscription = ownWatch(a, watchId);
      store.removeSubscriptionById(subscription.id);
      logChange(a, "watch removed");
      const remaining = store.listRepositorySubscriptions(a.guild.id, subscription.repository).length;
      return `Stopped watching **${WATCH_NAMES[subscription.watch]}** for **${subscription.repository}**.${remaining ? "" : " It has no other watches, so it's no longer watched at all."}`;
    },

    setPaused(a, watchId, paused) {
      startChange(a);
      const subscription = ownWatch(a, watchId);
      if (Boolean(subscription.paused) === paused) {
        return paused ? "That watch is already paused." : "That watch is already running.";
      }
      store.updateSubscriptionById(subscription.id, { paused });
      logChange(a, paused ? "watch paused" : "watch resumed");
      const name = WATCH_NAMES[subscription.watch] ?? subscription.watch;
      return paused
        ? `Paused **${name}** for **${subscription.repository}**. Nothing is posted until you resume it. What happens while it's paused is posted on the next check.`
        : `Resumed **${name}** for **${subscription.repository}**. The next check posts what happened while it was paused.`;
    },

    disconnectGitHub(a) {
      startChange(a);
      if (!store.getGuildGitHub?.(a.guild.id)) {
        return "This server wasn't connected to GitHub.";
      }
      store.removeGuildGitHub(a.guild.id);
      logChange(a, "GitHub disconnected");
      return "Disconnected GitHub. This server now uses the bot's shared access, so watches of private repositories will stop working. To remove the app from GitHub too, uninstall it in your GitHub settings under Applications.";
    },

    /** A fresh GitHub App install link for this server and person (valid 15 minutes). */
    githubConnectUrl(a) {
      if (!githubApp) {
        throw new PanelError("Connecting your own GitHub isn't set up on this bot.", 404);
      }
      return githubApp.installUrl(a.guild.id, a.userId, { fromDashboard: true });
    },
  };
}

module.exports = { createPanelService, PanelError, canManage, guildIconUrl, settingsFor, UPDATE_CHOICES };

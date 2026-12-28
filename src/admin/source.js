const fs = require("node:fs");
const path = require("node:path");
const { recentLogs, minimumLevel, LEVELS } = require("../logging");

// Event kinds that are announcements (the rest are joins, errors, ...).
const ANNOUNCEMENT_KINDS = ["releases", "deployments", "tags", "commits", "issues", "pulls", "stars", "digest"];
const DAY_MS = 24 * 60 * 60 * 1000;

function readGitCommit(root) {
  try {
    const head = fs.readFileSync(path.join(root, ".git", "HEAD"), "utf8").trim();
    if (!head.startsWith("ref:")) {
      return head.slice(0, 7);
    }
    const ref = head.slice(5).trim();
    const loose = path.join(root, ".git", ref);
    if (fs.existsSync(loose)) {
      return fs.readFileSync(loose, "utf8").trim().slice(0, 7);
    }
    const packed = fs.readFileSync(path.join(root, ".git", "packed-refs"), "utf8");
    return packed.split("\n").find((line) => line.endsWith(` ${ref}`))?.slice(0, 7) ?? null;
  } catch {
    return null;
  }
}

function fileSize(file) {
  try {
    return fs.statSync(file).size;
  } catch {
    return 0;
  }
}

/**
 * Everything the dashboard shows, read from the Discord client and the
 * database, plus the actions it can take.
 */
function createDashboardSource({
  client,
  store,
  github,
  getPoller = () => null,
  broadcaster = null,
  botOwners = new Set(),
  config = {},
  startedAt = Date.now(),
  log = console,
}) {
  const root = path.resolve(__dirname, "..", "..");
  const packageVersion = (() => {
    try {
      return JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
    } catch {
      return null;
    }
  })();

  const guildName = (id) => client.guilds.cache.get(id)?.name ?? null;

  function describeGuild(guild, subscriptions) {
    const own = subscriptions.filter((subscription) => subscription.guild_id === guild.id);
    const channelId = store.getChannel(guild.id);
    const connection = store.getGuildGitHub?.(guild.id) ?? null;
    return {
      id: guild.id,
      name: guild.name,
      iconUrl: guild.iconURL?.({ size: 64, extension: "png" }) ?? null,
      memberCount: guild.memberCount ?? null,
      ownerId: guild.ownerId ?? null,
      ownerName: guild.ownerId ? client.users.cache.get(guild.ownerId)?.username ?? null : null,
      joinedAt: guild.joinedTimestamp ?? null,
      watches: own.length,
      repositories: new Set(own.map((subscription) => subscription.repository.toLowerCase())).size,
      failing: own.filter((subscription) => subscription.last_error).length,
      channelId,
      channelName: channelId ? client.channels.cache.get(channelId)?.name ?? null : null,
      updates: store.getUpdatesSetting?.(guild.id) ?? null,
      github: connection ? { account: connection.account, connectedAt: connection.connected_at } : null,
    };
  }

  function describeWatch(subscription) {
    return {
      id: subscription.id,
      repository: subscription.repository,
      watch: subscription.watch ?? "releases",
      guildId: subscription.guild_id,
      guildName: guildName(subscription.guild_id),
      channelId: subscription.channel_id,
      channelName: subscription.channel_id ? client.channels.cache.get(subscription.channel_id)?.name ?? null : null,
      error: subscription.last_error,
      checkedAt: subscription.last_checked_at,
      settings: [
        subscription.branch ? `branch ${subscription.branch}` : null,
        subscription.environment ? `env ${subscription.environment}` : null,
        subscription.watch === "releases" && subscription.include_prereleases === false ? "no pre-releases" : null,
        subscription.filter ? `filter ${subscription.filter}` : null,
        subscription.skip_bots ? "skips bots" : null,
        subscription.files_only ? "files only" : null,
        subscription.threads ? "threads" : null,
        subscription.dm ? "DM" : null,
        subscription.digest ? `${subscription.digest} digest` : null,
        subscription.ping_role_id ? "role ping" : null,
      ].filter(Boolean),
    };
  }

  function describeEvent(event) {
    return {
      id: event.id,
      at: event.at,
      kind: event.kind,
      guildId: event.guild_id,
      guildName: event.guild_id ? guildName(event.guild_id) : null,
      repository: event.repository,
      detail: event.detail,
    };
  }

  return {
    summary() {
      const subscriptions = store.listAllSubscriptions();
      const status = getPoller()?.status?.() ?? {};
      const pollIntervalMs = (config.pollIntervalSeconds ?? 300) * 1000;
      const rate = github?.rateLimit?.() ?? {};
      return {
        bot: {
          id: client.user?.id ?? null,
          name: client.user?.username ?? "GitHub Releases",
          avatarUrl: client.user?.displayAvatarURL?.({ size: 128, extension: "png" }) ?? null,
        },
        servers: client.guilds.cache.size,
        serversThisWeek: [...client.guilds.cache.values()].filter((guild) => guild.joinedTimestamp > Date.now() - 7 * DAY_MS).length,
        repositories: new Set(subscriptions.map((subscription) => subscription.repository.toLowerCase())).size,
        watches: subscriptions.length,
        failing: subscriptions.filter((subscription) => subscription.last_error).length,
        announcements24h: store.countEvents?.({ since: Date.now() - DAY_MS, kinds: ANNOUNCEMENT_KINDS }) ?? 0,
        announcements7d: store.countEvents?.({ since: Date.now() - 7 * DAY_MS, kinds: ANNOUNCEMENT_KINDS }) ?? 0,
        lastCheckAt: status.lastPollFinishedAt ?? null,
        nextCheckAt: status.lastPollStartedAt ? status.lastPollStartedAt + pollIntervalMs : null,
        checking: Boolean(status.lastPollStartedAt && (!status.lastPollFinishedAt || status.lastPollStartedAt > status.lastPollFinishedAt)),
        lastWebhookAt: status.lastWebhookAt ?? null,
        pollIntervalMs,
        online: client.isReady?.() ?? false,
        ping: Number.isFinite(client.ws?.ping) && client.ws.ping >= 0 ? Math.round(client.ws.ping) : null,
        uptimeMs: Date.now() - startedAt,
        rate: { limit: rate.limit ?? null, remaining: rate.remaining ?? null, resetAt: rate.resetAt ?? null },
        hasToken: Boolean(config.githubToken),
        version: packageVersion,
        commit: readGitCommit(root),
      };
    },

    /** Announcements per day for the last `days` days, oldest first. */
    activityByDay(days = 14) {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const first = new Date(today);
      first.setDate(first.getDate() - (days - 1));
      const rows = store.countEventsByDay?.(first.getTime()) ?? [];
      const result = [];
      for (let index = 0; index < days; index += 1) {
        const day = new Date(first);
        day.setDate(first.getDate() + index);
        const key = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
        const counts = {};
        for (const row of rows) {
          if (row.day === key && ANNOUNCEMENT_KINDS.includes(row.kind)) {
            counts[row.kind] = row.count;
          }
        }
        result.push({ day: key, date: day.getTime(), counts, total: Object.values(counts).reduce((sum, count) => sum + count, 0) });
      }
      return result;
    },

    watchTypes() {
      const counts = {};
      for (const subscription of store.listAllSubscriptions()) {
        const watch = subscription.watch ?? "releases";
        counts[watch] = (counts[watch] ?? 0) + 1;
      }
      return Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([watch, count]) => ({ watch, count }));
    },

    events(options = {}) {
      return (store.listEvents?.(options) ?? []).map(describeEvent);
    },

    servers() {
      const subscriptions = store.listAllSubscriptions();
      return [...client.guilds.cache.values()]
        .map((guild) => describeGuild(guild, subscriptions))
        .sort((a, b) => b.watches - a.watches || a.name.localeCompare(b.name));
    },

    server(id) {
      const guild = client.guilds.cache.get(id);
      if (!guild) {
        return null;
      }
      const subscriptions = store.listAllSubscriptions();
      return {
        ...describeGuild(guild, subscriptions),
        watchList: subscriptions.filter((subscription) => subscription.guild_id === id).map(describeWatch),
        events: (store.listEvents?.({ guildId: id, limit: 25 }) ?? []).map(describeEvent),
      };
    },

    watches() {
      return store.listAllSubscriptions().map(describeWatch);
    },

    logs(afterId = 0) {
      return recentLogs(afterId);
    },

    broadcasts() {
      return {
        servers: client.guilds.cache.size,
        owners: botOwners.size,
        preview: broadcaster ? { dm: broadcaster.preview("dm"), channel: broadcaster.preview("channel") } : null,
        status: broadcaster?.status() ?? null,
        history: (store.listBroadcasts?.(15) ?? []).map((item) => ({ ...item, startedByName: client.users.cache.get(item.started_by)?.username ?? null })),
      };
    },

    system() {
      const memory = process.memoryUsage();
      const databasePath = config.databasePath ?? null;
      const databaseBytes = databasePath && databasePath !== ":memory:"
        ? fileSize(databasePath) + fileSize(`${databasePath}-wal`)
        : 0;
      const levelName = Object.entries(LEVELS).find(([, value]) => value === minimumLevel())?.[0] ?? "info";
      const app = config.githubApp ?? {};
      const appConfigured = Boolean(app.appId && app.slug && app.privateKey && app.clientId && app.clientSecret && app.publicUrl);
      return {
        versions: {
          bot: packageVersion,
          commit: readGitCommit(root),
          node: process.version,
          discordjs: (() => {
            try {
              return require("discord.js").version;
            } catch {
              return null;
            }
          })(),
        },
        memory: { rss: memory.rss, heapUsed: memory.heapUsed },
        databaseBytes,
        platform: `${process.platform} ${process.arch}`,
        logLevel: levelName === "trace" ? "all" : levelName,
        checks: [
          {
            label: "GitHub token",
            state: config.githubToken ? "ok" : "warn",
            detail: config.githubToken ? "Set: 5,000 requests an hour" : "Not set: 60 requests an hour, shared with the host's IP",
          },
          {
            label: "Instant delivery (GITHUB_WEBHOOK_SECRET)",
            state: config.githubWebhookSecret ? "ok" : "off",
            detail: config.githubWebhookSecret
              ? `GitHub can POST to ${config.githubApp?.publicUrl ? `${config.githubApp.publicUrl}/github/webhook` : "/github/webhook"}`
              : "Off: watches are checked on the poll interval only",
          },
          {
            label: "Per-server GitHub (GitHub App)",
            state: appConfigured ? "ok" : "off",
            detail: appConfigured ? "Servers can use /github connect" : "Not set up. /github connect is unavailable",
          },
          {
            label: "Bot owners",
            state: botOwners.size ? "ok" : "warn",
            detail: botOwners.size ? `${botOwners.size} known: can send updates` : "None known. Set BOT_OWNER_IDS",
          },
          {
            label: "Owner server (OWNER_GUILD_ID)",
            state: config.ownerGuildId ? "ok" : "off",
            detail: config.ownerGuildId ? `/broadcast is in ${guildName(config.ownerGuildId) ?? config.ownerGuildId}` : "Not set: /broadcast isn't registered (the Updates page still works)",
          },
          {
            label: "Private repositories (PRIVATE_REPO_SERVERS)",
            state: config.privateRepositoryServers?.length ? "ok" : "off",
            detail: config.privateRepositoryServers?.length ? `${config.privateRepositoryServers.length} server(s) may use the bot token's private repositories` : "Off: servers only see public repositories (or their own via /github connect)",
          },
          {
            label: "Dashboard password",
            state: (config.dashboardPassword?.length ?? 0) >= 16 ? "ok" : "warn",
            detail: (config.dashboardPassword?.length ?? 0) >= 16 ? "Long enough" : "Short. Use at least 16 random characters",
          },
          {
            label: "Dashboard for server managers (DISCORD_CLIENT_SECRET)",
            state: config.discordClientSecret && config.githubApp?.publicUrl ? "ok" : config.discordClientSecret ? "warn" : "off",
            detail: config.discordClientSecret && config.githubApp?.publicUrl
              ? "Sign in with Discord at /dashboard"
              : config.discordClientSecret ? "Set PUBLIC_URL to turn it on" : "Off: set DISCORD_CLIENT_SECRET and PUBLIC_URL",
          },
          {
            label: "Public page",
            state: config.publicPage ? "ok" : "off",
            detail: config.publicPage ? "Shown at /" : "Off",
          },
          {
            label: "discordbotlist.com",
            state: config.discordBotListToken ? "ok" : "off",
            detail: [config.discordBotListToken ? "Stats and commands posted" : "No token", config.voteWebhookSecret ? "votes webhook on" : null].filter(Boolean).join(", "),
          },
          {
            label: "Support server link",
            state: config.supportServerUrl ? "ok" : "off",
            detail: config.supportServerUrl ? "Shown in /help" : "Not set",
          },
        ],
        pollIntervalSeconds: config.pollIntervalSeconds ?? 300,
      };
    },

    // Actions. Each returns a short message for the page.
    async checkNow() {
      const poller = getPoller();
      if (!poller) {
        throw new Error("The bot isn't checking yet. Try again in a moment.");
      }
      void poller.poll();
      log.info("Dashboard: started a check");
      return "Check started. Numbers update when it finishes.";
    },
    async leaveServer(id) {
      const guild = client.guilds.cache.get(id);
      if (!guild) {
        throw new Error("The bot isn't in that server.");
      }
      await guild.leave();
      log.info(`Dashboard: left server ${id}`);
      return `Left ${guild.name}. Its settings were deleted.`;
    },
    async removeWatch(id) {
      const subscription = store.getSubscriptionById?.(Number(id));
      if (!subscription) {
        throw new Error("That watch doesn't exist anymore.");
      }
      store.removeSubscriptionById(subscription.id);
      log.info(`Dashboard: removed a ${subscription.watch} watch in server ${subscription.guild_id}`);
      return `Removed the ${subscription.watch} watch of ${subscription.repository}.`;
    },
    async disconnectGitHub(id) {
      if (!store.removeGuildGitHub?.(id)) {
        throw new Error("That server wasn't connected to GitHub.");
      }
      log.info(`Dashboard: disconnected GitHub for server ${id}`);
      return "Disconnected. That server now uses the bot's shared GitHub access.";
    },
  };
}

module.exports = { createDashboardSource, ANNOUNCEMENT_KINDS };

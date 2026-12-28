const crypto = require("node:crypto");
const { serverLabel } = require("./serverLabel");
const { ChannelType } = require("discord.js");
const {
  commitLine,
  createCommitsMessage,
  createDeploymentMessage,
  createDigestMessage,
  createIssueMessage,
  createPullMessage,
  createReleaseMessage,
  createStarMessage,
  createTagMessage,
} = require("./format");

const MAX_ITEMS_PER_CHECK = 10;
// Releases are watched for edited notes or new files for a week.
const EDIT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
// With "files only", a release without files yet is retried for an hour
// (CI often uploads files a few minutes after publishing).
const FILES_WAIT_MS = 60 * 60 * 1000;
const DIGEST_PERIODS = { daily: 24 * 60 * 60 * 1000, weekly: 7 * 24 * 60 * 60 * 1000 };
const DIGEST_WATCHES = new Set(["commits", "tags", "issues", "pulls"]);
const MAX_DIGEST_ITEMS = 500;
// The dashboard's activity log keeps 30 days.
const EVENT_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/** 10, 50, 100, 250, 500, 1k, 2.5k, 5k, 10k, then every 10k. */
function starMilestone(stars) {
  const fixed = [10, 50, 100, 250, 500, 1000, 2500, 5000, 10000];
  if (stars >= 10000) {
    return Math.floor(stars / 10000) * 10000;
  }
  let reached = 0;
  for (const milestone of fixed) {
    if (stars >= milestone) {
      reached = milestone;
    }
  }
  return reached;
}

/** True when `name` matches one of the comma-separated globs (* and ?), or there's no filter. */
function matchesGlob(filter, name) {
  if (!filter) {
    return true;
  }
  return filter.split(",").map((part) => part.trim()).filter(Boolean).some((pattern) => {
    const source = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
    return new RegExp(`^${source}$`, "i").test(String(name ?? ""));
  });
}

/** True when the item has one of the comma-separated labels, or there's no filter. */
function hasLabel(filter, labels) {
  if (!filter) {
    return true;
  }
  const wanted = filter.split(",").map((part) => part.trim().toLowerCase()).filter(Boolean);
  const names = (labels ?? []).map((label) => String(typeof label === "string" ? label : label?.name ?? "").toLowerCase());
  return wanted.some((label) => names.includes(label));
}

function isBot(user) {
  return user?.type === "Bot" || /\[bot\]$/i.test(user?.login ?? "");
}

/** Commits from bots, and ones marked [skip ci] or starting with "chore:". */
function isNoiseCommit(commit) {
  const message = commit.commit?.message ?? "";
  return isBot(commit.author) || isBot(commit.committer)
    || /\[(skip ci|ci skip|no ci|skip actions)\]/i.test(message)
    || /^chore(\([^)]*\))?!?:/i.test(message);
}

/** What a release announcement shows, to notice when it's edited. */
function releaseHash(release) {
  const assets = (release.assets ?? []).map((asset) => [asset.name, asset.size]);
  return crypto.createHash("sha1")
    .update(JSON.stringify([release.name, release.tag_name, release.body, release.prerelease, assets]))
    .digest("hex");
}

function styleOf(subscription) {
  return { color: subscription.color ?? null, notes: subscription.notes ?? null, title: subscription.title ?? null };
}

const MAX_TAGS_PER_CHECK = MAX_ITEMS_PER_CHECK;
// Deployments still running are re-checked on later checks for up to a day.
const MAX_PENDING_DEPLOYMENTS = 10;
const PENDING_DEPLOYMENT_TIMEOUT_MS = 24 * 60 * 60 * 1000;
const FINISHED_DEPLOYMENT_STATES = new Set(["success", "failure", "error", "inactive"]);

function watchesReleases(watch) {
  return watch === "releases";
}

function watchesDeployments(watch) {
  return watch === "deployments";
}

/** Deployment checkpoint: the newest deployment ID seen, and ones still running. */
function parseDeploymentCheckpoint(checkpoint) {
  try {
    const parsed = JSON.parse(checkpoint ?? "");
    if (parsed && Number.isSafeInteger(parsed.last)) {
      return { last: parsed.last, pending: Array.isArray(parsed.pending) ? parsed.pending : [] };
    }
  } catch {
    // Not set yet.
  }
  return null;
}

/**
 * Records where a newly added (or re-configured) subscription starts, so that
 * existing releases, tags or commits are not announced.
 */
async function createBaseline(github, { repository, watch = "releases", branch = null, environment = null }) {
  if (watch === "tags") {
    const tags = await github.getTags(repository);
    return { last_release_id: null, checkpoint: JSON.stringify(tags.map((tag) => tag.name)) };
  }
  if (watch === "commits") {
    const commits = await github.getCommits(repository, branch);
    return { last_release_id: null, checkpoint: commits[0]?.sha ?? null };
  }
  if (watch === "issues") {
    const issues = await github.getIssues(repository);
    return { last_release_id: null, checkpoint: String(Math.max(0, ...issues.map((issue) => issue.number))) };
  }
  if (watch === "pulls") {
    const pulls = await github.getMergedPulls(repository);
    return { last_release_id: null, checkpoint: String(Math.max(0, ...pulls.map((pull) => Date.parse(pull.merged_at) || 0))) };
  }
  if (watch === "stars") {
    const info = await github.getRepository(repository);
    return { last_release_id: null, checkpoint: String(starMilestone(info.stargazers_count ?? 0)) };
  }
  const baseline = { last_release_id: null, checkpoint: null };
  if (watchesReleases(watch)) {
    const latest = await github.getLatestRelease(repository);
    baseline.last_release_id = latest?.id ?? null;
  }
  if (watchesDeployments(watch)) {
    const deployments = await github.getDeployments(repository, environment);
    baseline.checkpoint = JSON.stringify({ last: deployments[0]?.id ?? 0, pending: [] });
  }
  return baseline;
}

function parseSeenTags(checkpoint) {
  if (checkpoint === null || checkpoint === undefined) {
    return null;
  }
  try {
    const parsed = JSON.parse(checkpoint);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Sends a message and, in Announcement channels, publishes it to following servers. */
async function sendAnnouncement(channel, message, logger = console) {
  const sent = await channel.send(message);
  if (channel.type === ChannelType.GuildAnnouncement && typeof sent?.crosspost === "function") {
    try {
      await sent.crosspost();
    } catch (error) {
      logger.error(`Couldn't publish an announcement in server "${serverLabel(channel.guild?.name, channel.guildId)}": ${error.message}`);
    }
  }
  return sent;
}

/**
 * Wraps the GitHub client so that, during one check, identical requests are
 * made only once. When several servers watch the same repository, GitHub is
 * asked once and every server gets the same answer.
 */
/**
 * What changed since the previous deployment to the same environment: the
 * commits between the two, or null when there's nothing to compare with.
 */
async function getDeploymentChanges(github, repository, deployment, deployments, logger = console) {
  if (!deployment.sha || typeof github.compareCommits !== "function") {
    return null;
  }
  const previous = deployments.find((other) => other.id < deployment.id
    && other.environment === deployment.environment
    && other.sha
    && other.sha !== deployment.sha);
  if (!previous) {
    return null;
  }
  try {
    const comparison = await github.compareCommits(repository, previous.sha, deployment.sha);
    return {
      commits: [...comparison.commits].reverse(), // newest first
      total: comparison.total_commits ?? comparison.commits.length,
      compareUrl: comparison.html_url || `https://github.com/${repository}/compare/${previous.sha}...${deployment.sha}`,
    };
  } catch (error) {
    (logger.warn ?? logger.info)(`Couldn't get the changes for a deployment: ${hideRepository(error.message, repository)}`);
    return null;
  }
}

/** Error text for logs, with the repository's name taken out. */
function hideRepository(message, repository) {
  const escaped = repository.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return String(message)
    .replace(new RegExp(`\\brepository\\s+${escaped}`, "gi"), "the repository")
    .replace(new RegExp(escaped, "gi"), "the repository");
}

function createSharedGitHub(github) {
  const cache = new Map();
  const shared = (method) => (...args) => {
    const key = JSON.stringify([method, ...args]);
    if (!cache.has(key)) {
      cache.set(key, github[method](...args));
    }
    return cache.get(key);
  };
  return {
    getNewReleases: shared("getNewReleases"),
    getTags: shared("getTags"),
    getCommits: shared("getCommits"),
    getDeployments: shared("getDeployments"),
    getDeploymentStatuses: shared("getDeploymentStatuses"),
    compareCommits: shared("compareCommits"),
    getIssues: shared("getIssues"),
    getMergedPulls: shared("getMergedPulls"),
    getRecentReleases: shared("getRecentReleases"),
    getRepository: shared("getRepository"),
    requestCount: () => cache.size,
  };
}

const VISIBILITY_TTL_MS = 60 * 60 * 1000;

function createPoller({
  client,
  store,
  github: baseGitHub,
  logger = console,
  canUsePrivateRepositories = () => false,
  // The GitHub client for a server: its own GitHub App connection, or the bot's.
  githubFor = () => baseGitHub,
  // True when GITHUB_WEBHOOK_SECRET is set, so /status can say delivery is instant.
  webhooks = false,
  // How long to wait for more events for the same watch before checking it once.
  coalesceMs = 250,
}) {
  // Whether each repository is private, rechecked hourly, so a repository that
  // turns private stops being announced in servers that may not see it.
  const visibility = new Map();
  const serverName = (guildId) => `"${serverLabel(client.guilds?.cache?.get(guildId)?.name, guildId)}"`;
  async function isPrivate(repository) {
    const key = repository.toLowerCase();
    const cached = visibility.get(key);
    if (cached && Date.now() - cached.at < VISIBILITY_TTL_MS) {
      return cached.private;
    }
    const info = await baseGitHub.getRepository(repository);
    visibility.set(key, { private: info.private, at: Date.now() });
    return info.private;
  }

  // During a check, one deduplicating wrapper per GitHub client, so servers
  // sharing a connection share requests, and different connections never do.
  let sharedClients = null;
  function githubForGuild(guildId) {
    const base = githubFor(guildId) ?? baseGitHub;
    if (!sharedClients) {
      return base;
    }
    if (!sharedClients.has(base)) {
      sharedClients.set(base, createSharedGitHub(base));
    }
    return sharedClients.get(base);
  }

  let currentPoll = null;
  const status = {
    lastPollStartedAt: null,
    lastPollFinishedAt: null,
    deferred: 0,
    webhookDeliveries: 0,
    lastWebhookAt: null,
    webhooks,
  };
  const locks = new Map();
  const coalesce = new Map();
  let ratePaused = false;
  let stopped = false;

  // Different repositories are checked a few at a time. Leave a little of
  // GitHub's budget, so a busy check can't spend the account into a 403.
  const CONCURRENCY = 4;
  const RATE_RESERVE = 50;

  function clientForGuild(guildId) {
    return githubFor(guildId) ?? baseGitHub;
  }

  function rateBlocked(githubClient) {
    const rate = typeof githubClient?.rateLimit === "function" ? githubClient.rateLimit() : null;
    if (!rate || rate.remaining === null || rate.remaining === undefined) return false;
    if (!(rate.resetAt > Date.now())) return false;
    return rate.remaining < RATE_RESERVE;
  }

  function poll() {
    if (!currentPoll) {
      status.lastPollStartedAt = Date.now();
      logger.trace?.("Check started");
      currentPoll = (async () => {
        sharedClients = new Map();
        try {
          const subscriptions = store.listAllSubscriptions();
          const active = subscriptions.filter((row) => !row.paused);
          const queue = active.slice();
          let deferred = 0;
          const worker = async () => {
            let subscription = queue.shift();
            while (subscription && !stopped) {
              if (rateBlocked(clientForGuild(subscription.guild_id))) {
                deferred += 1;
              } else {
                await pollSubscription(subscription);
              }
              subscription = queue.shift();
            }
          };
          const workers = Math.min(CONCURRENCY, Math.max(1, queue.length));
          await Promise.all(Array.from({ length: workers }, () => worker()));
          status.deferred = deferred;
          if (deferred > 0) {
            if (!ratePaused) {
              ratePaused = true;
              logger.warn(`Left ${deferred} of ${active.length} watches unchecked: GitHub's rate limit is nearly used up. They are tried again on the next check.`);
            }
          } else if (ratePaused) {
            ratePaused = false;
            logger.info("GitHub's rate limit recovered; every watch is being checked again.");
          }
          store.pruneAnnouncements?.(Date.now() - EDIT_WINDOW_MS);
          store.pruneEvents?.(Date.now() - EVENT_RETENTION_MS);
        } catch (error) {
          logger.error(`Release polling failed: ${error.message}`);
        }
      })().finally(() => {
        sharedClients = null;
        status.lastPollFinishedAt = Date.now();
        logger.trace?.(`Check finished in ${status.lastPollFinishedAt - status.lastPollStartedAt} ms`);
        currentPoll = null;
      });
    }
    return currentPoll;
  }

  async function stop() {
    stopped = true;
    for (const slot of coalesce.values()) clearTimeout(slot.timer);
    coalesce.clear();
    if (currentPoll) {
      await currentPoll;
    }
  }

  // The last error logged for each server + repository, so the same error
  // is logged once instead of on every check.
  const loggedErrors = new Map();

  function record(subscription, error) {
    const { guild_id: guildId, repository } = subscription;
    const watch = subscription.watch ?? "releases";
    store.recordCheck?.(subscription.id, error);
    const key = `${guildId}:${repository.toLowerCase()}:${watch}`;
    const previous = loggedErrors.get(key);
    if (error && error !== previous) {
      loggedErrors.set(key, error);
      store.addEvent?.("error", { guildId, repository, detail: watch });
      (logger.warn ?? logger.error)(`Couldn't check a ${watch} watch in server ${serverName(guildId)}: ${hideRepository(error, repository)} (logged once until it changes; see /status)`);
    } else if (!error && previous) {
      loggedErrors.delete(key);
      store.addEvent?.("recovered", { guildId, repository, detail: watch });
      logger.info(`A ${watch} watch in server ${serverName(guildId)} is working again.`);
    }
  }

  /** Where a watch's announcements go: a DM to whoever added it, or a channel. */
  async function resolveTarget(subscription) {
    if (subscription.dm) {
      if (!subscription.added_by) {
        return { error: "Nobody to send direct messages to. Turn off `dm` or add the watch again." };
      }
      const user = await client.users.fetch(subscription.added_by);
      return { target: await user.createDM(), isDm: true };
    }
    const channelId = subscription.channel_id || store.getChannel(subscription.guild_id);
    if (!channelId) {
      return { error: "No announcement channel is set." };
    }
    const channel = await client.channels.fetch(channelId);
    if (!channel?.isTextBased() || typeof channel.send !== "function") {
      return { error: "The announcement channel is unavailable." };
    }
    return { target: channel, isDm: false };
  }

  /**
   * One check of a watch at a time. A webhook and the regular poll can both
   * notice the same release; the second one re-reads the checkpoint, so it
   * isn't announced twice.
   */
  async function pollSubscription(subscription) {
    const key = subscription.id ?? `${subscription.guild_id}:${subscription.repository}:${subscription.watch}`;
    const previous = locks.get(key) ?? Promise.resolve();
    let release;
    const gate = new Promise((done) => { release = done; });
    const tail = previous.catch(() => {}).then(() => gate);
    locks.set(key, tail);
    await previous.catch(() => {});
    try {
      const fresh = subscription.id != null && typeof store.getSubscriptionById === "function"
        ? store.getSubscriptionById(subscription.id)
        : subscription;
      if (fresh && !fresh.paused) await runSubscription(fresh);
    } finally {
      release();
      if (locks.get(key) === tail) locks.delete(key);
    }
  }

  function subscriptionsFor(repository, watchTypes) {
    const wanted = new Set(watchTypes);
    const rows = typeof store.listByRepository === "function"
      ? store.listByRepository(repository)
      : store.listAllSubscriptions().filter((row) => row.repository.toLowerCase() === String(repository).toLowerCase());
    return rows.filter((row) => !row.paused && wanted.has(row.watch ?? "releases"));
  }

  /** Wake the watches a webhook named. Bursts for one watch become one check. */
  function notify(repository, watchTypes) {
    status.webhookDeliveries += 1;
    status.lastWebhookAt = Date.now();
    if (stopped) return Promise.resolve();
    return Promise.all(subscriptionsFor(repository, watchTypes).map((subscription) => enqueue(subscription))).then(() => {});
  }

  function enqueue(subscription) {
    const key = subscription.id;
    const existing = coalesce.get(key);
    if (existing) return existing.promise;
    let resolve;
    const promise = new Promise((done) => { resolve = done; });
    const slot = { promise, timer: null };
    coalesce.set(key, slot);
    const fire = () => {
      if (coalesce.get(key) === slot) coalesce.delete(key);
      if (stopped) {
        resolve();
        return;
      }
      pollSubscription(subscription).then(resolve, (error) => {
        logger.error(`Couldn't check a watch after a webhook: ${error.message}`);
        resolve();
      });
    };
    if (coalesceMs <= 0) {
      fire();
    } else {
      slot.timer = setTimeout(fire, coalesceMs);
      slot.timer.unref?.();
    }
    return promise;
  }

  async function runSubscription(subscription) {
    const { guild_id: guildId, repository } = subscription;
    logger.trace?.(`Checking ${repository} (${subscription.watch}) for server ${serverName(guildId)}`);
    if (!subscription.dm && !subscription.channel_id && !store.getChannel(guildId)) {
      record(subscription, "No announcement channel is set.");
      return;
    }

    try {
      if (!canUsePrivateRepositories(guildId) && await isPrivate(repository)) {
        record(subscription, `Repository ${repository} was not found or is not accessible.`);
        return;
      }
      const { target, isDm, error } = await resolveTarget(subscription);
      if (error) {
        record(subscription, error);
        return;
      }
      const context = { subscription, channel: target, isDm, github: githubForGuild(guildId) };

      const watch = subscription.watch ?? "releases";
      if (watch === "tags") {
        await pollTags(context);
      } else if (watch === "commits") {
        await pollCommits(context);
      } else if (watch === "issues") {
        await pollIssues(context);
      } else if (watch === "pulls") {
        await pollPulls(context);
      } else if (watch === "stars") {
        await pollStars(context);
      } else if (watchesDeployments(watch)) {
        await pollDeployments(context);
      } else {
        await pollReleases(context);
        await updateEditedReleases(context);
      }
      await sendDigestIfDue(context);
      record(subscription, null);
    } catch (error) {
      record(subscription, error.message);
    }
  }

  function digestPeriod(subscription) {
    return DIGEST_WATCHES.has(subscription.watch) ? DIGEST_PERIODS[subscription.digest] ?? null : null;
  }

  /**
   * Posts one item: straight away, or into the digest when the watch has one.
   * `digestLines` are the item's lines in a digest.
   */
  async function deliver({ subscription, channel, isDm }, message, { digestLines = [], itemKey = null, hash = null, threadName = null, label = null } = {}) {
    if (digestPeriod(subscription)) {
      const queued = store.listDigestItems(subscription.id).length;
      for (const line of digestLines.slice(0, Math.max(0, MAX_DIGEST_ITEMS - queued))) {
        store.addDigestItem(subscription.id, line);
      }
      return null;
    }
    const sent = await sendAnnouncement(channel, message, logger);
    store.addEvent?.(subscription.watch ?? "releases", { guildId: subscription.guild_id, repository: subscription.repository, detail: label });
    if (subscription.threads && !isDm && threadName && typeof sent?.startThread === "function") {
      try {
        await sent.startThread({ name: threadName.slice(0, 100), autoArchiveDuration: 1440 });
      } catch (error) {
        logger.warn?.(`Couldn't open a thread in server ${serverName(subscription.guild_id)}: ${error.message}`);
      }
    }
    if (itemKey && hash && sent?.id) {
      store.saveAnnouncement?.(subscription.id, itemKey, { channelId: sent.channelId ?? channel.id, messageId: sent.id, contentHash: hash });
    }
    return sent;
  }

  async function sendDigestIfDue({ subscription, channel }) {
    const period = digestPeriod(subscription);
    if (!period) {
      return;
    }
    const now = Date.now();
    const fresh = store.getSubscription?.(subscription.guild_id, subscription.repository, subscription.watch) ?? subscription;
    if (!fresh.last_digest_at) {
      store.updateSubscriptionById(subscription.id, { last_digest_at: now });
      return;
    }
    if (now - fresh.last_digest_at < period) {
      return;
    }
    const items = store.listDigestItems(subscription.id);
    if (items.length > 0) {
      await sendAnnouncement(channel, createDigestMessage(subscription.repository, subscription.watch, items.map((item) => item.line), {
        period: subscription.digest,
        pingRoleId: subscription.ping_role_id,
        style: styleOf(subscription),
      }), logger);
      store.clearDigestItems(subscription.id, items.at(-1).id);
      store.addEvent?.("digest", { guildId: subscription.guild_id, repository: subscription.repository, detail: `${items.length} ${subscription.watch}` });
      logger.info(`Digest with ${items.length} items in server ${serverName(subscription.guild_id)}`);
    }
    store.updateSubscriptionById(subscription.id, { last_digest_at: now });
  }

  async function pollReleases(context) {
    const { subscription, github } = context;
    const { guild_id: guildId, repository, last_release_id: lastReleaseId } = subscription;
    const includePrereleases = subscription.include_prereleases !== false;
    const releases = await github.getNewReleases(repository, lastReleaseId);
    for (const release of releases) {
      let skip = release.draft || (release.prerelease && !includePrereleases)
        || !matchesGlob(subscription.filter, release.tag_name);
      if (!skip && subscription.files_only && !(release.assets?.length > 0)) {
        const age = Date.now() - Date.parse(release.published_at || release.created_at || 0);
        if (age < FILES_WAIT_MS) {
          return; // Files may still be uploading; try again next check.
        }
        skip = true;
      }
      if (!skip) {
        await deliver(context, createReleaseMessage(repository, release, {
          pingRoleId: subscription.ping_role_id,
          style: styleOf(subscription),
        }), { itemKey: release.id, hash: releaseHash(release), threadName: `${release.tag_name || "Release"} discussion`, label: release.tag_name || null });
        logger.info(`New release in server ${serverName(guildId)}`);
      }
      store.updateSubscriptionById(subscription.id, { last_release_id: release.id });
    }
  }

  /** Edits recent announcements when a release's notes or files change. */
  async function updateEditedReleases({ subscription, github, isDm }) {
    if (isDm || typeof store.listRecentAnnouncements !== "function" || typeof github.getRecentReleases !== "function") {
      return;
    }
    const announced = store.listRecentAnnouncements(subscription.id, Date.now() - EDIT_WINDOW_MS);
    if (announced.length === 0) {
      return;
    }
    const byKey = new Map(announced.map((item) => [item.item_key, item]));
    const releases = await github.getRecentReleases(subscription.repository, 10);
    for (const release of releases) {
      const stored = byKey.get(String(release.id));
      if (!stored) {
        continue;
      }
      const hash = releaseHash(release);
      if (hash === stored.content_hash) {
        continue;
      }
      try {
        const channel = await client.channels.fetch(stored.channel_id);
        const message = await channel.messages.fetch(stored.message_id);
        const updated = createReleaseMessage(subscription.repository, release, {
          pingRoleId: subscription.ping_role_id,
          style: styleOf(subscription),
        });
        await message.edit({ components: updated.components, allowedMentions: { parse: [] } });
        store.addEvent?.("edited", { guildId: subscription.guild_id, repository: subscription.repository, detail: release.tag_name || null });
        logger.info(`Updated an edited release in server ${serverName(subscription.guild_id)}`);
      } catch (error) {
        logger.warn?.(`Couldn't update an edited release in server ${serverName(subscription.guild_id)}: ${error.message}`);
      }
      // Recorded either way, so a deleted message isn't retried every check.
      store.updateAnnouncementHash(subscription.id, release.id, hash);
    }
  }

  async function pollTags(context) {
    const { subscription, github } = context;
    const { guild_id: guildId, repository } = subscription;
    const tags = await github.getTags(repository);
    const names = tags.map((tag) => tag.name);
    const seen = parseSeenTags(subscription.checkpoint);
    if (seen === null) {
      store.updateSubscriptionById(subscription.id, { checkpoint: JSON.stringify(names) });
      return;
    }

    const seenSet = new Set(seen);
    // GitHub lists newer-looking tags first; announce the oldest new tag first.
    const fresh = tags.filter((tag) => !seenSet.has(tag.name)).reverse();
    if (fresh.length > MAX_TAGS_PER_CHECK) {
      logger.info(`${fresh.length} new tags at once in server ${serverName(guildId)}; announcing the newest ${MAX_TAGS_PER_CHECK}`);
    }
    for (const tag of fresh.slice(-MAX_TAGS_PER_CHECK)) {
      if (matchesGlob(subscription.filter, tag.name)) {
        await deliver(context, createTagMessage(repository, tag, {
          pingRoleId: subscription.ping_role_id,
          style: styleOf(subscription),
        }), {
          digestLines: [`[\`${tag.name}\`](https://github.com/${repository}/tree/${encodeURIComponent(tag.name)})`],
          threadName: `${tag.name} discussion`,
          label: tag.name,
        });
        logger.info(`New tag in server ${serverName(guildId)}`);
      }
      seenSet.add(tag.name);
      store.updateSubscriptionById(subscription.id, { checkpoint: JSON.stringify([...seenSet]) });
    }
    store.updateSubscriptionById(subscription.id, { checkpoint: JSON.stringify(names) });
  }

  /**
   * Announces deployments once they succeed (for example a website going
   * live). Deployments that fail, or are replaced before succeeding, are
   * skipped. Ones still running are checked again on the next check.
   */
  async function pollDeployments(context) {
    const { subscription, github } = context;
    const { guild_id: guildId, repository, environment } = subscription;
    const deployments = await github.getDeployments(repository, environment);
    const state = parseDeploymentCheckpoint(subscription.checkpoint);
    if (!state) {
      store.updateSubscriptionById(subscription.id, { checkpoint: JSON.stringify({ last: deployments[0]?.id ?? 0, pending: [] }) });
      return;
    }

    const now = Date.now();
    const byId = new Map(deployments.map((deployment) => [deployment.id, deployment]));
    const fresh = deployments.filter((deployment) => deployment.id > state.last).reverse(); // oldest first
    const toCheck = [
      ...state.pending.filter((item) => now - item.since < PENDING_DEPLOYMENT_TIMEOUT_MS),
      ...fresh.map((deployment) => ({ id: deployment.id, since: now })),
    ].slice(-MAX_PENDING_DEPLOYMENTS);

    const stillPending = [];
    for (const item of toCheck) {
      const deployment = byId.get(item.id);
      if (!deployment) {
        continue; // No longer in the recent list.
      }
      const statuses = await github.getDeploymentStatuses(repository, deployment.id);
      const latest = statuses[0];
      if (!latest || !FINISHED_DEPLOYMENT_STATES.has(latest.state)) {
        stillPending.push(item);
        continue;
      }
      if (latest.state === "success") {
        await deliver(context, createDeploymentMessage(repository, deployment, latest, {
          pingRoleId: subscription.ping_role_id,
          changes: await getDeploymentChanges(github, repository, deployment, deployments, logger),
          style: styleOf(subscription),
        }), { threadName: `Deployment to ${deployment.environment || "environment"}`, label: deployment.environment || null });
        logger.info(`New deployment in server ${serverName(guildId)}`);
      }
    }

    const last = Math.max(state.last, ...deployments.map((deployment) => deployment.id));
    store.updateSubscriptionById(subscription.id, { checkpoint: JSON.stringify({ last, pending: stillPending }) });
  }

  async function pollCommits(context) {
    const { subscription, github } = context;
    const { guild_id: guildId, repository, checkpoint: previousSha } = subscription;
    const commits = await github.getCommits(repository, subscription.branch);
    if (commits.length === 0) {
      return;
    }
    if (!previousSha) {
      store.updateSubscriptionById(subscription.id, { checkpoint: commits[0].sha });
      return;
    }

    const index = commits.findIndex((commit) => commit.sha === previousSha);
    const all = index === -1 ? commits : commits.slice(0, index);
    const fresh = subscription.skip_bots ? all.filter((commit) => !isNoiseCommit(commit)) : all;
    if (fresh.length > 0) {
      await deliver(context, createCommitsMessage(repository, subscription.branch, fresh, {
        previousSha,
        incomplete: index === -1,
        pingRoleId: subscription.ping_role_id,
        style: styleOf(subscription),
      }), {
        digestLines: [...fresh].reverse().map(commitLine),
        threadName: `${fresh.length} new commit${fresh.length === 1 ? "" : "s"}`,
        label: `${fresh.length} commit${fresh.length === 1 ? "" : "s"}`,
      });
      logger.info(`${fresh.length === 1 ? "New commit" : `${fresh.length} new commits`} in server ${serverName(guildId)}`);
    }
    if (all.length > 0) {
      store.updateSubscriptionById(subscription.id, { checkpoint: commits[0].sha });
    }
  }

  async function pollIssues(context) {
    const { subscription, github } = context;
    const { guild_id: guildId, repository } = subscription;
    const issues = await github.getIssues(repository);
    const last = Number(subscription.checkpoint);
    const newest = Math.max(0, ...issues.map((issue) => issue.number));
    if (!Number.isFinite(last) || subscription.checkpoint === null) {
      store.updateSubscriptionById(subscription.id, { checkpoint: String(newest) });
      return;
    }
    const fresh = issues.filter((issue) => issue.number > last).sort((a, b) => a.number - b.number).slice(-MAX_ITEMS_PER_CHECK);
    for (const issue of fresh) {
      if (hasLabel(subscription.filter, issue.labels) && !(subscription.skip_bots && isBot(issue.user))) {
        await deliver(context, createIssueMessage(repository, issue, {
          pingRoleId: subscription.ping_role_id,
          style: styleOf(subscription),
        }), {
          digestLines: [`[#${issue.number}](${issue.html_url}) ${String(issue.title ?? "").slice(0, 100)}`],
          threadName: `#${issue.number} ${issue.title ?? ""}`,
          label: `#${issue.number}`,
        });
        logger.info(`New issue in server ${serverName(guildId)}`);
      }
      store.updateSubscriptionById(subscription.id, { checkpoint: String(issue.number) });
    }
    if (newest > last) {
      store.updateSubscriptionById(subscription.id, { checkpoint: String(newest) });
    }
  }

  async function pollPulls(context) {
    const { subscription, github } = context;
    const { guild_id: guildId, repository } = subscription;
    const pulls = await github.getMergedPulls(repository);
    const mergedAt = (pull) => Date.parse(pull.merged_at) || 0;
    const last = Number(subscription.checkpoint);
    const newest = Math.max(0, ...pulls.map(mergedAt));
    if (!Number.isFinite(last) || subscription.checkpoint === null) {
      store.updateSubscriptionById(subscription.id, { checkpoint: String(newest) });
      return;
    }
    const fresh = pulls.filter((pull) => mergedAt(pull) > last).sort((a, b) => mergedAt(a) - mergedAt(b)).slice(-MAX_ITEMS_PER_CHECK);
    for (const pull of fresh) {
      if (hasLabel(subscription.filter, pull.labels) && !(subscription.skip_bots && isBot(pull.user))) {
        await deliver(context, createPullMessage(repository, pull, {
          pingRoleId: subscription.ping_role_id,
          style: styleOf(subscription),
        }), {
          digestLines: [`[#${pull.number}](${pull.html_url}) ${String(pull.title ?? "").slice(0, 100)}`],
          threadName: `#${pull.number} ${pull.title ?? ""}`,
          label: `#${pull.number}`,
        });
        logger.info(`Merged pull request in server ${serverName(guildId)}`);
      }
      store.updateSubscriptionById(subscription.id, { checkpoint: String(mergedAt(pull)) });
    }
    if (newest > last) {
      store.updateSubscriptionById(subscription.id, { checkpoint: String(newest) });
    }
  }

  async function pollStars(context) {
    const { subscription, github } = context;
    const info = await github.getRepository(subscription.repository);
    const stars = info.stargazers_count ?? 0;
    const reached = starMilestone(stars);
    const last = Number(subscription.checkpoint) || 0;
    if (subscription.checkpoint === null) {
      store.updateSubscriptionById(subscription.id, { checkpoint: String(reached) });
      return;
    }
    if (reached > last) {
      await deliver(context, createStarMessage(subscription.repository, reached, stars), { label: `${reached} stars` });
      logger.info(`Star milestone in server ${serverName(subscription.guild_id)}`);
      store.updateSubscriptionById(subscription.id, { checkpoint: String(reached) });
    }
  }

  return { poll, stop, notify, status: () => ({ ...status }) };
}

module.exports = {
  hideRepository,
  getDeploymentChanges,
  createPoller,
  createBaseline,
  createSharedGitHub,
  sendAnnouncement,
  starMilestone,
  matchesGlob,
  hasLabel,
  isNoiseCommit,
  releaseHash,
};

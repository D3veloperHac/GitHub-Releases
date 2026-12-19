const { serverLabel } = require("./serverLabel");
const { ChannelType } = require("discord.js");
const {
  createCommitsMessage,
  createDeploymentMessage,
  createReleaseMessage,
  createTagMessage,
} = require("./format");

const MAX_TAGS_PER_CHECK = 10;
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
    requestCount: () => cache.size,
  };
}

const VISIBILITY_TTL_MS = 60 * 60 * 1000;

function createPoller({ client, store, github: baseGitHub, logger = console, canUsePrivateRepositories = () => false }) {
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

  let github = baseGitHub;
  let currentPoll = null;
  const status = { lastPollStartedAt: null, lastPollFinishedAt: null };

  function poll() {
    if (!currentPoll) {
      status.lastPollStartedAt = Date.now();
      currentPoll = (async () => {
        github = createSharedGitHub(baseGitHub);
        try {
          const subscriptions = store.listAllSubscriptions();
          for (const subscription of subscriptions) {
            await pollSubscription(subscription);
          }
        } catch (error) {
          logger.error(`Release polling failed: ${error.message}`);
        }
      })().finally(() => {
        github = baseGitHub;
        status.lastPollFinishedAt = Date.now();
        currentPoll = null;
      });
    }
    return currentPoll;
  }

  async function stop() {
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
      (logger.warn ?? logger.error)(`Couldn't check a ${watch} watch in server ${serverName(guildId)}: ${hideRepository(error, repository)} (logged once until it changes; see /status)`);
    } else if (!error && previous) {
      loggedErrors.delete(key);
      logger.info(`A ${watch} watch in server ${serverName(guildId)} is working again.`);
    }
  }

  async function pollSubscription(subscription) {
    const { guild_id: guildId, repository } = subscription;
    const channelId = subscription.channel_id || store.getChannel(guildId);
    if (!channelId) {
      record(subscription, "No announcement channel is set.");
      return;
    }

    try {
      if (!canUsePrivateRepositories(guildId) && await isPrivate(repository)) {
        record(subscription, `Repository ${repository} was not found or is not accessible.`);
        return;
      }
      const channel = await client.channels.fetch(channelId);
      if (!channel?.isTextBased() || typeof channel.send !== "function") {
        record(subscription, "The announcement channel is unavailable.");
        return;
      }

      const watch = subscription.watch ?? "releases";
      if (watch === "tags") {
        await pollTags(subscription, channel);
      } else if (watch === "commits") {
        await pollCommits(subscription, channel);
      } else {
        if (watchesReleases(watch)) {
          await pollReleases(subscription, channel);
        }
        if (watchesDeployments(watch)) {
          await pollDeployments(subscription, channel);
        }
      }
      record(subscription, null);
    } catch (error) {
      record(subscription, error.message);
    }
  }

  async function pollReleases(subscription, channel) {
    const { guild_id: guildId, repository, last_release_id: lastReleaseId } = subscription;
    const includePrereleases = subscription.include_prereleases !== false;
    const releases = await github.getNewReleases(repository, lastReleaseId);
    for (const release of releases) {
      const skip = release.draft || (release.prerelease && !includePrereleases);
      if (!skip) {
        await sendAnnouncement(channel, createReleaseMessage(repository, release, {
          pingRoleId: subscription.ping_role_id,
        }), logger);
        logger.info(`New release in server ${serverName(guildId)}`);
      }
      store.updateSubscriptionById(subscription.id, { last_release_id: release.id });
    }
  }

  async function pollTags(subscription, channel) {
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
      await sendAnnouncement(channel, createTagMessage(repository, tag, {
        pingRoleId: subscription.ping_role_id,
      }), logger);
      seenSet.add(tag.name);
      store.updateSubscriptionById(subscription.id, { checkpoint: JSON.stringify([...seenSet]) });
      logger.info(`New tag in server ${serverName(guildId)}`);
    }
    store.updateSubscriptionById(subscription.id, { checkpoint: JSON.stringify(names) });
  }

  /**
   * Announces deployments once they succeed (for example a website going
   * live). Deployments that fail, or are replaced before succeeding, are
   * skipped. Ones still running are checked again on the next check.
   */
  async function pollDeployments(subscription, channel) {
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
        await sendAnnouncement(channel, createDeploymentMessage(repository, deployment, latest, {
          pingRoleId: subscription.ping_role_id,
          changes: await getDeploymentChanges(github, repository, deployment, deployments, logger),
        }), logger);
        logger.info(`New deployment in server ${serverName(guildId)}`);
      }
    }

    const last = Math.max(state.last, ...deployments.map((deployment) => deployment.id));
    store.updateSubscriptionById(subscription.id, { checkpoint: JSON.stringify({ last, pending: stillPending }) });
  }

  async function pollCommits(subscription, channel) {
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
    const fresh = index === -1 ? commits : commits.slice(0, index);
    if (fresh.length === 0) {
      return;
    }
    await sendAnnouncement(channel, createCommitsMessage(repository, subscription.branch, fresh, {
      previousSha,
      incomplete: index === -1,
      pingRoleId: subscription.ping_role_id,
    }), logger);
    store.updateSubscriptionById(subscription.id, { checkpoint: commits[0].sha });
    logger.info(`${fresh.length === 1 ? "New commit" : `${fresh.length} new commits`} in server ${serverName(guildId)}`);
  }

  return { poll, stop, status: () => ({ ...status }) };
}

module.exports = { hideRepository, getDeploymentChanges, createPoller, createBaseline, createSharedGitHub, sendAnnouncement };

const { ChannelType } = require("discord.js");
const { createReleaseMessage, createTagMessage, createCommitsMessage } = require("./format");

const MAX_TAGS_PER_CHECK = 10;

/**
 * Records where a newly added (or re-configured) subscription starts, so that
 * existing releases, tags or commits are not announced.
 */
async function createBaseline(github, { repository, watch = "releases", branch = null }) {
  if (watch === "tags") {
    const tags = await github.getTags(repository);
    return { last_release_id: null, checkpoint: JSON.stringify(tags.map((tag) => tag.name)) };
  }
  if (watch === "commits") {
    const commits = await github.getCommits(repository, branch);
    return { last_release_id: null, checkpoint: commits[0]?.sha ?? null };
  }
  const latest = await github.getLatestRelease(repository);
  return { last_release_id: latest?.id ?? null, checkpoint: null };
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
      logger.error(`Couldn't publish announcement in channel ${channel.id}: ${error.message}`);
    }
  }
  return sent;
}

/**
 * Wraps the GitHub client so that, during one check, identical requests are
 * made only once. When several servers watch the same repository, GitHub is
 * asked once and every server gets the same answer.
 */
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
    requestCount: () => cache.size,
  };
}

function createPoller({ client, store, github: baseGitHub, logger = console }) {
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

  function record(guildId, repository, error) {
    store.recordCheck?.(guildId, repository, error);
    const key = `${guildId}:${repository.toLowerCase()}`;
    const previous = loggedErrors.get(key);
    if (error && error !== previous) {
      loggedErrors.set(key, error);
      logger.error(`Couldn't check ${repository} for server ${guildId}: ${error} (This is logged once until it changes; see /status.)`);
    } else if (!error && previous) {
      loggedErrors.delete(key);
      logger.info(`${repository} for server ${guildId} is working again.`);
    }
  }

  async function pollSubscription(subscription) {
    const { guild_id: guildId, repository } = subscription;
    const channelId = subscription.channel_id || store.getChannel(guildId);
    if (!channelId) {
      record(guildId, repository, "No announcement channel is set.");
      return;
    }

    try {
      const channel = await client.channels.fetch(channelId);
      if (!channel?.isTextBased() || typeof channel.send !== "function") {
        record(guildId, repository, "The announcement channel is unavailable.");
        return;
      }

      const watch = subscription.watch ?? "releases";
      if (watch === "tags") {
        await pollTags(subscription, channel);
      } else if (watch === "commits") {
        await pollCommits(subscription, channel);
      } else {
        await pollReleases(subscription, channel);
      }
      record(guildId, repository, null);
    } catch (error) {
      record(guildId, repository, error.message);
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
        logger.info(`Announced ${repository} ${release.tag_name || release.id} in server ${guildId}.`);
      }
      store.updateLastRelease(guildId, repository, release.id);
    }
  }

  async function pollTags(subscription, channel) {
    const { guild_id: guildId, repository } = subscription;
    const tags = await github.getTags(repository);
    const names = tags.map((tag) => tag.name);
    const seen = parseSeenTags(subscription.checkpoint);
    if (seen === null) {
      store.updateCheckpoint(guildId, repository, JSON.stringify(names));
      return;
    }

    const seenSet = new Set(seen);
    // GitHub lists newer-looking tags first; announce the oldest new tag first.
    const fresh = tags.filter((tag) => !seenSet.has(tag.name)).reverse();
    if (fresh.length > MAX_TAGS_PER_CHECK) {
      logger.info(`${repository} has ${fresh.length} new tags; announcing the newest ${MAX_TAGS_PER_CHECK}.`);
    }
    for (const tag of fresh.slice(-MAX_TAGS_PER_CHECK)) {
      await sendAnnouncement(channel, createTagMessage(repository, tag, {
        pingRoleId: subscription.ping_role_id,
      }), logger);
      seenSet.add(tag.name);
      store.updateCheckpoint(guildId, repository, JSON.stringify([...seenSet]));
      logger.info(`Announced tag ${repository} ${tag.name} in server ${guildId}.`);
    }
    store.updateCheckpoint(guildId, repository, JSON.stringify(names));
  }

  async function pollCommits(subscription, channel) {
    const { guild_id: guildId, repository, checkpoint: previousSha } = subscription;
    const commits = await github.getCommits(repository, subscription.branch);
    if (commits.length === 0) {
      return;
    }
    if (!previousSha) {
      store.updateCheckpoint(guildId, repository, commits[0].sha);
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
    store.updateCheckpoint(guildId, repository, commits[0].sha);
    logger.info(`Announced ${fresh.length} commit(s) on ${repository} in server ${guildId}.`);
  }

  return { poll, stop, status: () => ({ ...status }) };
}

module.exports = { createPoller, createBaseline, createSharedGitHub, sendAnnouncement };

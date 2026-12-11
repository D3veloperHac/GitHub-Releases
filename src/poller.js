const { createReleaseEmbed } = require("./format");

function createPoller({ client, store, github, logger = console }) {
  let currentPoll = null;

  function poll() {
    if (!currentPoll) {
      currentPoll = (async () => {
        try {
          const subscriptions = store.listAllSubscriptions();
          for (const subscription of subscriptions) {
            await pollSubscription(subscription);
          }
        } catch (error) {
          logger.error(`Release polling failed: ${error.message}`);
        }
      })().finally(() => {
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

  async function pollSubscription(subscription) {
    const { guild_id: guildId, repository, last_release_id: lastReleaseId } = subscription;
    const channelId = store.getChannel(guildId);
    if (!channelId) {
      return;
    }

    try {
      const channel = await client.channels.fetch(channelId);
      if (!channel?.isTextBased() || typeof channel.send !== "function") {
        logger.error(`Configured announcement channel is unavailable for server ${guildId}.`);
        return;
      }

      const releases = await github.getNewReleases(repository, lastReleaseId);
      for (const release of releases) {
        await channel.send({
          embeds: [createReleaseEmbed(repository, release)],
          allowedMentions: { parse: [] },
        });
        store.updateLastRelease(guildId, repository, release.id);
        logger.info(`Announced ${repository} ${release.tag_name || release.id} in server ${guildId}.`);
      }
    } catch (error) {
      logger.error(`Couldn't check ${repository} for server ${guildId}: ${error.message}`);
    }
  }

  return { poll, stop };
}

module.exports = { createPoller };

const API = "https://discordbotlist.com/api/v1/bots";

/**
 * Keeps the bot's page on discordbotlist.com up to date: its slash commands and
 * server count. Does nothing without a discordbotlist.com token.
 */
function createBotListClient({ token, botId, fetchImpl = fetch, log = console }) {
  async function post(path, body) {
    const response = await fetchImpl(`${API}/${botId}/${path}`, {
      method: "POST",
      headers: { Authorization: `Bot ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      const detail = (await response.text().catch(() => "")).slice(0, 200);
      throw new Error(`HTTP ${response.status}${detail ? `: ${detail}` : ""}${response.status === 401 || response.status === 403 ? " (check DISCORDBOTLIST_TOKEN)" : ""}`);
    }
  }

  async function postCommands(commands) {
    if (!token) return;
    try {
      await post("commands", commands.map((command) => (typeof command.toJSON === "function" ? command.toJSON() : command)));
      (log.debug ?? log.info)("Sent the command list to discordbotlist.com.");
    } catch (error) {
      log.error(`Couldn't send the command list to discordbotlist.com: ${error.message}`);
    }
  }

  let lastGuilds = null;
  async function postStats(guilds) {
    if (!token || guilds === lastGuilds) return;
    try {
      await post("stats", { guilds });
      lastGuilds = guilds;
    } catch (error) {
      log.error(`Couldn't send the server count to discordbotlist.com: ${error.message}`);
    }
  }

  return { postCommands, postStats };
}

module.exports = { createBotListClient };

const fs = require("node:fs");
const path = require("node:path");
const Database = require("better-sqlite3");

const WATCH_TYPES = ["releases", "tags", "commits", "deployments", "releases+deployments"];

// Columns added after the first version of the bot. Existing databases are
// upgraded in place when the bot starts.
const SUBSCRIPTION_COLUMNS = [
  ["watch", "TEXT NOT NULL DEFAULT 'releases'"],
  ["branch", "TEXT"],
  ["environment", "TEXT"],
  ["channel_id", "TEXT"],
  ["ping_role_id", "TEXT"],
  ["include_prereleases", "INTEGER NOT NULL DEFAULT 1"],
  ["checkpoint", "TEXT"],
  ["last_checked_at", "INTEGER"],
  ["last_error", "TEXT"],
];

// Settings that /repo settings may change.
const UPDATABLE_FIELDS = new Set([
  "watch",
  "branch",
  "environment",
  "channel_id",
  "ping_role_id",
  "include_prereleases",
  "last_release_id",
  "checkpoint",
]);

function openDatabase(databasePath) {
  if (databasePath !== ":memory:") {
    fs.mkdirSync(path.dirname(path.resolve(databasePath)), { recursive: true });
  }

  const db = new Database(databasePath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(`
    CREATE TABLE IF NOT EXISTS guild_settings (
      guild_id TEXT PRIMARY KEY,
      channel_id TEXT
    );

    CREATE TABLE IF NOT EXISTS subscriptions (
      guild_id TEXT NOT NULL,
      repository TEXT COLLATE NOCASE NOT NULL,
      last_release_id INTEGER,
      PRIMARY KEY (guild_id, repository),
      FOREIGN KEY (guild_id) REFERENCES guild_settings(guild_id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS subscriptions_repository_idx
      ON subscriptions(repository);
  `);

  const existing = new Set(db.prepare("PRAGMA table_info(subscriptions)").all().map((column) => column.name));
  for (const [name, definition] of SUBSCRIPTION_COLUMNS) {
    if (!existing.has(name)) {
      db.exec(`ALTER TABLE subscriptions ADD COLUMN ${name} ${definition}`);
    }
  }
  return db;
}

function rowToSubscription(row) {
  if (!row) {
    return null;
  }
  return { ...row, include_prereleases: row.include_prereleases === 1 };
}

function createStore(db) {
  const setChannel = db.prepare(`
    INSERT INTO guild_settings (guild_id, channel_id) VALUES (?, ?)
    ON CONFLICT(guild_id) DO UPDATE SET channel_id = excluded.channel_id
  `);
  const addSubscription = db.prepare(`
    INSERT OR IGNORE INTO subscriptions (
      guild_id, repository, last_release_id, watch, branch, environment, channel_id,
      ping_role_id, include_prereleases, checkpoint
    ) VALUES (
      @guildId, @repository, @lastReleaseId, @watch, @branch, @environment, @channelId,
      @pingRoleId, @includePrereleases, @checkpoint
    )
  `);
  const ensureGuild = db.prepare(`
    INSERT OR IGNORE INTO guild_settings (guild_id, channel_id) VALUES (?, NULL)
  `);
  const removeSubscription = db.prepare(`
    DELETE FROM subscriptions WHERE guild_id = ? AND repository = ?
  `);
  const getSubscription = db.prepare(`
    SELECT * FROM subscriptions WHERE guild_id = ? AND repository = ?
  `);
  const recordCheck = db.prepare(`
    UPDATE subscriptions SET last_checked_at = ?, last_error = ?
    WHERE guild_id = ? AND repository = ?
  `);

  return {
    setChannel(guildId, channelId) {
      setChannel.run(guildId, channelId);
    },
    getChannel(guildId) {
      return db.prepare("SELECT channel_id FROM guild_settings WHERE guild_id = ?")
        .get(guildId)?.channel_id ?? null;
    },
    /**
     * Adds a subscription. `options` may set watch, branch, channelId,
     * pingRoleId, includePrereleases and checkpoint. Returns false if the
     * repository is already monitored in this server.
     */
    addSubscription(guildId, repository, lastReleaseId, options = {}) {
      return db.transaction(() => {
        ensureGuild.run(guildId);
        return addSubscription.run({
          guildId,
          repository,
          lastReleaseId,
          watch: options.watch ?? "releases",
          branch: options.branch ?? null,
          environment: options.environment ?? null,
          channelId: options.channelId ?? null,
          pingRoleId: options.pingRoleId ?? null,
          includePrereleases: options.includePrereleases === false ? 0 : 1,
          checkpoint: options.checkpoint ?? null,
        }).changes === 1;
      })();
    },
    removeSubscription(guildId, repository) {
      return removeSubscription.run(guildId, repository).changes === 1;
    },
    getSubscription(guildId, repository) {
      return rowToSubscription(getSubscription.get(guildId, repository));
    },
    updateSubscription(guildId, repository, changes) {
      const entries = Object.entries(changes).filter(([key]) => UPDATABLE_FIELDS.has(key));
      if (entries.length === 0) {
        return false;
      }
      const assignments = entries.map(([key]) => `${key} = @${key}`).join(", ");
      const values = Object.fromEntries(entries.map(([key, value]) => [
        key,
        typeof value === "boolean" ? Number(value) : value,
      ]));
      return db.prepare(`
        UPDATE subscriptions SET ${assignments}
        WHERE guild_id = @guildId AND repository = @repository
      `).run({ ...values, guildId, repository }).changes === 1;
    },
    listSubscriptions(guildId) {
      return db.prepare(`
        SELECT * FROM subscriptions WHERE guild_id = ?
        ORDER BY repository COLLATE NOCASE
      `).all(guildId).map(rowToSubscription);
    },
    listAllSubscriptions() {
      return db.prepare(`
        SELECT * FROM subscriptions ORDER BY guild_id, repository COLLATE NOCASE
      `).all().map(rowToSubscription);
    },
    updateLastRelease(guildId, repository, releaseId) {
      db.prepare(`
        UPDATE subscriptions SET last_release_id = ?
        WHERE guild_id = ? AND repository = ?
      `).run(releaseId, guildId, repository);
    },
    updateCheckpoint(guildId, repository, checkpoint) {
      db.prepare(`
        UPDATE subscriptions SET checkpoint = ?
        WHERE guild_id = ? AND repository = ?
      `).run(checkpoint, guildId, repository);
    },
    /** Deletes everything stored for a server. Returns the number of repositories removed. */
    removeGuild(guildId) {
      return db.transaction(() => {
        const removed = db.prepare("DELETE FROM subscriptions WHERE guild_id = ?").run(guildId).changes;
        db.prepare("DELETE FROM guild_settings WHERE guild_id = ?").run(guildId);
        return removed;
      })();
    },
    /** IDs of every server with stored settings or repositories. */
    listGuildIds() {
      return db.prepare(`
        SELECT guild_id FROM guild_settings
        UNION SELECT guild_id FROM subscriptions
      `).all().map((row) => row.guild_id);
    },
    recordCheck(guildId, repository, error = null, checkedAt = Date.now()) {
      recordCheck.run(checkedAt, error, guildId, repository);
    },
    close() {
      db.close();
    },
  };
}

module.exports = { openDatabase, createStore, WATCH_TYPES };

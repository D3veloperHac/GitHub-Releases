const fs = require("node:fs");
const path = require("node:path");
const Database = require("better-sqlite3");

const WATCH_TYPES = ["releases", "deployments", "tags", "commits"];

const SUBSCRIPTIONS_TABLE = `
  CREATE TABLE IF NOT EXISTS subscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    repository TEXT COLLATE NOCASE NOT NULL,
    watch TEXT NOT NULL DEFAULT 'releases',
    last_release_id INTEGER,
    branch TEXT,
    environment TEXT,
    channel_id TEXT,
    ping_role_id TEXT,
    include_prereleases INTEGER NOT NULL DEFAULT 1,
    checkpoint TEXT,
    last_checked_at INTEGER,
    last_error TEXT,
    UNIQUE (guild_id, repository, watch),
    FOREIGN KEY (guild_id) REFERENCES guild_settings(guild_id) ON DELETE CASCADE
  )
`;

// Columns copied when upgrading an older database, with the value used when
// the older table doesn't have the column yet.
const COPIED_COLUMNS = [
  ["guild_id", null],
  ["repository", null],
  ["watch", "'releases'"],
  ["last_release_id", "NULL"],
  ["branch", "NULL"],
  ["environment", "NULL"],
  ["channel_id", "NULL"],
  ["ping_role_id", "NULL"],
  ["include_prereleases", "1"],
  ["checkpoint", "NULL"],
  ["last_checked_at", "NULL"],
  ["last_error", "NULL"],
];

// Settings that may be changed after a watch is added.
const UPDATABLE_FIELDS = new Set([
  "branch",
  "environment",
  "channel_id",
  "ping_role_id",
  "include_prereleases",
  "last_release_id",
  "checkpoint",
]);

/**
 * Upgrades databases from before a repository could have several watches
 * (one row per repository) to one row per repository and watch. A combined
 * "releases+deployments" watch becomes two watches.
 */
function upgradeSubscriptions(db) {
  const columns = new Set(db.prepare("PRAGMA table_info(subscriptions)").all().map((column) => column.name));
  if (columns.size === 0 || columns.has("id")) {
    return;
  }
  const select = COPIED_COLUMNS
    .map(([name, fallback]) => (columns.has(name) ? name : `${fallback} AS ${name}`))
    .join(", ");
  const names = COPIED_COLUMNS.map(([name]) => name).join(", ");

  db.transaction(() => {
    db.exec("ALTER TABLE subscriptions RENAME TO subscriptions_old");
    db.exec(SUBSCRIPTIONS_TABLE);
    const old = `SELECT ${select} FROM subscriptions_old`;
    db.exec(`
      INSERT INTO subscriptions (${names})
      SELECT ${names} FROM (${old}) WHERE watch <> 'releases+deployments';

      INSERT INTO subscriptions (${names})
      SELECT guild_id, repository, 'releases', last_release_id, NULL, NULL, channel_id, ping_role_id,
             include_prereleases, NULL, last_checked_at, last_error
      FROM (${old}) WHERE watch = 'releases+deployments';

      INSERT INTO subscriptions (${names})
      SELECT guild_id, repository, 'deployments', NULL, NULL, environment, channel_id, ping_role_id,
             include_prereleases, checkpoint, last_checked_at, last_error
      FROM (${old}) WHERE watch = 'releases+deployments';

      DROP TABLE subscriptions_old;
    `);
  })();
}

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
  `);
  upgradeSubscriptions(db);
  db.exec(SUBSCRIPTIONS_TABLE);
  db.exec("CREATE INDEX IF NOT EXISTS subscriptions_repository_idx ON subscriptions(repository)");
  return db;
}

function rowToSubscription(row) {
  if (!row) {
    return null;
  }
  return { ...row, include_prereleases: row.include_prereleases === 1 };
}

// Order used when listing a repository's watches.
const WATCH_ORDER = `CASE watch WHEN 'releases' THEN 0 WHEN 'deployments' THEN 1 WHEN 'tags' THEN 2 ELSE 3 END`;

function toUpdate(changes) {
  const entries = Object.entries(changes).filter(([key]) => UPDATABLE_FIELDS.has(key));
  return {
    assignments: entries.map(([key]) => `${key} = @${key}`).join(", "),
    values: Object.fromEntries(entries.map(([key, value]) => [key, typeof value === "boolean" ? Number(value) : value])),
  };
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
  const listRepository = db.prepare(`
    SELECT * FROM subscriptions WHERE guild_id = ? AND repository = ? ORDER BY ${WATCH_ORDER}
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
     * Adds a watch for a repository. `options` may set watch (default
     * "releases"), branch, environment, channelId, pingRoleId,
     * includePrereleases and checkpoint. Returns false if this repository
     * already has that watch in this server.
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
    /** Removes one watch, or every watch of the repository when `watch` is omitted. Returns how many were removed. */
    removeSubscription(guildId, repository, watch = null) {
      if (watch) {
        return db.prepare("DELETE FROM subscriptions WHERE guild_id = ? AND repository = ? AND watch = ?")
          .run(guildId, repository, watch).changes;
      }
      return db.prepare("DELETE FROM subscriptions WHERE guild_id = ? AND repository = ?")
        .run(guildId, repository).changes;
    },
    /** One watch of a repository. Without `watch`, the repository's first watch (releases first). */
    getSubscription(guildId, repository, watch = null) {
      if (watch) {
        return rowToSubscription(db.prepare(
          "SELECT * FROM subscriptions WHERE guild_id = ? AND repository = ? AND watch = ?",
        ).get(guildId, repository, watch));
      }
      return rowToSubscription(listRepository.get(guildId, repository));
    },
    /** Every watch of one repository in a server. */
    listRepositorySubscriptions(guildId, repository) {
      return listRepository.all(guildId, repository).map(rowToSubscription);
    },
    updateSubscription(guildId, repository, watch, changes) {
      const { assignments, values } = toUpdate(changes);
      if (!assignments) {
        return false;
      }
      return db.prepare(`
        UPDATE subscriptions SET ${assignments}
        WHERE guild_id = @guildId AND repository = @repository AND watch = @watch
      `).run({ ...values, guildId, repository, watch }).changes === 1;
    },
    /** Updates a watch by its ID (used while checking). */
    updateSubscriptionById(id, changes) {
      const { assignments, values } = toUpdate(changes);
      if (!assignments) {
        return false;
      }
      return db.prepare(`UPDATE subscriptions SET ${assignments} WHERE id = @id`).run({ ...values, id }).changes === 1;
    },
    listSubscriptions(guildId) {
      return db.prepare(`
        SELECT * FROM subscriptions WHERE guild_id = ?
        ORDER BY repository COLLATE NOCASE, ${WATCH_ORDER}
      `).all(guildId).map(rowToSubscription);
    },
    listAllSubscriptions() {
      return db.prepare(`
        SELECT * FROM subscriptions ORDER BY guild_id, repository COLLATE NOCASE, ${WATCH_ORDER}
      `).all().map(rowToSubscription);
    },
    /** Deletes everything stored for a server. Returns the number of watches removed. */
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
    recordCheck(id, error = null, checkedAt = Date.now()) {
      db.prepare("UPDATE subscriptions SET last_checked_at = ?, last_error = ? WHERE id = ?").run(checkedAt, error, id);
    },
    close() {
      db.close();
    },
  };
}

module.exports = { openDatabase, createStore, WATCH_TYPES };

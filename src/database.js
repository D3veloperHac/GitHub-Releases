const fs = require("node:fs");
const path = require("node:path");
const Database = require("better-sqlite3");

const WATCH_TYPES = ["releases", "deployments", "tags", "commits", "issues", "pulls", "stars"];

// Columns added after the first release; added to older databases on start.
const EXTRA_COLUMNS = [
  ["added_by", "TEXT"],
  ["filter", "TEXT"],
  ["skip_bots", "INTEGER NOT NULL DEFAULT 0"],
  ["files_only", "INTEGER NOT NULL DEFAULT 0"],
  ["threads", "INTEGER NOT NULL DEFAULT 0"],
  ["dm", "INTEGER NOT NULL DEFAULT 0"],
  ["digest", "TEXT"],
  ["last_digest_at", "INTEGER"],
  ["color", "INTEGER"],
  ["notes", "TEXT"],
  ["title", "TEXT"],
  ["paused", "INTEGER NOT NULL DEFAULT 0"],
];
const BOOLEAN_COLUMNS = ["skip_bots", "files_only", "threads", "dm", "paused"];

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
  "filter",
  "skip_bots",
  "files_only",
  "threads",
  "dm",
  "digest",
  "last_digest_at",
  "color",
  "notes",
  "title",
  "added_by",
  "paused",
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
  if (!db.prepare("PRAGMA table_info(guild_settings)").all().some((column) => column.name === "updates")) {
    // Where bot update messages go: null (the sender's choice), dm, channel or off.
    db.exec("ALTER TABLE guild_settings ADD COLUMN updates TEXT");
  }
  upgradeSubscriptions(db);
  db.exec(SUBSCRIPTIONS_TABLE);
  const existing = new Set(db.prepare("PRAGMA table_info(subscriptions)").all().map((column) => column.name));
  for (const [name, type] of EXTRA_COLUMNS) {
    if (!existing.has(name)) {
      db.exec(`ALTER TABLE subscriptions ADD COLUMN ${name} ${type}`);
    }
  }
  db.exec("CREATE INDEX IF NOT EXISTS subscriptions_repository_idx ON subscriptions(repository)");
  db.exec(`
    CREATE TABLE IF NOT EXISTS announcements (
      subscription_id INTEGER NOT NULL,
      item_key TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (subscription_id, item_key),
      FOREIGN KEY (subscription_id) REFERENCES subscriptions(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS digest_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subscription_id INTEGER NOT NULL,
      line TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (subscription_id) REFERENCES subscriptions(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      at INTEGER NOT NULL,
      kind TEXT NOT NULL,
      guild_id TEXT,
      repository TEXT,
      detail TEXT
    );
    CREATE INDEX IF NOT EXISTS events_at_idx ON events(at);
    CREATE INDEX IF NOT EXISTS events_guild_idx ON events(guild_id, at);
    CREATE TABLE IF NOT EXISTS broadcasts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      started_at INTEGER NOT NULL,
      finished_at INTEGER,
      started_by TEXT,
      target TEXT,
      style TEXT,
      title TEXT,
      excerpt TEXT,
      total INTEGER NOT NULL DEFAULT 0,
      sent INTEGER NOT NULL DEFAULT 0,
      failed INTEGER NOT NULL DEFAULT 0,
      skipped INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS guild_github (
      guild_id TEXT PRIMARY KEY,
      installation_id INTEGER NOT NULL,
      account TEXT,
      connected_by TEXT,
      connected_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS dashboard_sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      user_json TEXT NOT NULL,
      access_token TEXT NOT NULL,
      refresh_token TEXT,
      csrf TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );
  `);
  return db;
}

function rowToSubscription(row) {
  if (!row) {
    return null;
  }
  const subscription = { ...row, include_prereleases: row.include_prereleases === 1 };
  for (const name of BOOLEAN_COLUMNS) {
    subscription[name] = row[name] === 1;
  }
  return subscription;
}

// Order used when listing a repository's watches.
const WATCH_ORDER = `CASE watch WHEN 'releases' THEN 0 WHEN 'deployments' THEN 1 WHEN 'tags' THEN 2 WHEN 'commits' THEN 3 WHEN 'issues' THEN 4 WHEN 'pulls' THEN 5 ELSE 6 END`;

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
      ping_role_id, include_prereleases, checkpoint, added_by, dm
    ) VALUES (
      @guildId, @repository, @lastReleaseId, @watch, @branch, @environment, @channelId,
      @pingRoleId, @includePrereleases, @checkpoint, @addedBy, @dm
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
          addedBy: options.addedBy ?? null,
          dm: options.dm ? 1 : 0,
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
    /** Every server's watches of one repository (the name match ignores case). */
    listByRepository(repository) {
      return db.prepare(`
        SELECT * FROM subscriptions WHERE repository = ? ORDER BY guild_id, ${WATCH_ORDER}
      `).all(repository).map(rowToSubscription);
    },
    /** Deletes everything stored for a server. Returns the number of watches removed. */
    removeGuild(guildId) {
      return db.transaction(() => {
        const removed = db.prepare("DELETE FROM subscriptions WHERE guild_id = ?").run(guildId).changes;
        db.prepare("DELETE FROM guild_settings WHERE guild_id = ?").run(guildId);
        db.prepare("DELETE FROM guild_github WHERE guild_id = ?").run(guildId);
        db.prepare("DELETE FROM events WHERE guild_id = ?").run(guildId);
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
    /**
     * Records something that happened, for the dashboard: an announcement
     * (kind = the watch type), "joined", "left", "error", "recovered", ...
     * `detail` is short: a version, an issue number, a count. Never titles.
     */
    addEvent(kind, { guildId = null, repository = null, detail = null } = {}, at = Date.now()) {
      db.prepare("INSERT INTO events (at, kind, guild_id, repository, detail) VALUES (?, ?, ?, ?, ?)")
        .run(at, kind, guildId, repository, detail === null || detail === undefined ? null : String(detail).slice(0, 200));
    },
    listEvents({ limit = 50, guildId = null, kinds = null, before = null } = {}) {
      const where = [];
      const values = [];
      if (guildId) {
        where.push("guild_id = ?");
        values.push(guildId);
      }
      if (kinds?.length) {
        where.push(`kind IN (${kinds.map(() => "?").join(", ")})`);
        values.push(...kinds);
      }
      if (before) {
        where.push("id < ?");
        values.push(before);
      }
      return db.prepare(`SELECT * FROM events ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY id DESC LIMIT ?`)
        .all(...values, Math.min(Math.max(1, limit), 500));
    },
    /** Events per local day and kind since `since` (ms). */
    countEventsByDay(since) {
      return db.prepare(`
        SELECT date(at / 1000, 'unixepoch', 'localtime') AS day, kind, COUNT(*) AS count
        FROM events WHERE at >= ? GROUP BY day, kind ORDER BY day
      `).all(since);
    },
    countEvents({ since = 0, kinds = null } = {}) {
      const filter = kinds?.length ? ` AND kind IN (${kinds.map(() => "?").join(", ")})` : "";
      return db.prepare(`SELECT COUNT(*) AS count FROM events WHERE at >= ?${filter}`).get(since, ...(kinds ?? [])).count;
    },
    pruneEvents(before) {
      return db.prepare("DELETE FROM events WHERE at < ?").run(before).changes;
    },
    addBroadcast(record) {
      return db.prepare(`
        INSERT INTO broadcasts (started_at, finished_at, started_by, target, style, title, excerpt, total, sent, failed, skipped)
        VALUES (@startedAt, @finishedAt, @by, @target, @style, @title, @excerpt, @total, @sent, @failed, @skipped)
      `).run({
        startedAt: record.startedAt,
        finishedAt: record.finishedAt ?? null,
        by: record.by ?? null,
        target: record.target ?? null,
        style: record.style ?? null,
        title: record.title || null,
        excerpt: record.excerpt ?? null,
        total: record.total ?? 0,
        sent: record.sent ?? 0,
        failed: record.failed ?? 0,
        skipped: record.skipped ?? 0,
      }).lastInsertRowid;
    },
    listBroadcasts(limit = 20) {
      return db.prepare("SELECT * FROM broadcasts ORDER BY started_at DESC, id DESC LIMIT ?").all(limit);
    },
    getSubscriptionById(id) {
      return rowToSubscription(db.prepare("SELECT * FROM subscriptions WHERE id = ?").get(id));
    },
    removeSubscriptionById(id) {
      return db.prepare("DELETE FROM subscriptions WHERE id = ?").run(id).changes;
    },
    /** Where this server wants bot update messages: null (default), "dm", "channel" or "off". */
    getUpdatesSetting(guildId) {
      return db.prepare("SELECT updates FROM guild_settings WHERE guild_id = ?").get(guildId)?.updates ?? null;
    },
    setUpdatesSetting(guildId, value) {
      db.prepare(`
        INSERT INTO guild_settings (guild_id, channel_id, updates) VALUES (?, NULL, ?)
        ON CONFLICT(guild_id) DO UPDATE SET updates = excluded.updates
      `).run(guildId, value);
    },
    /** The message an item (for example a release) was announced in, to edit it later. */
    getAnnouncement(subscriptionId, itemKey) {
      return db.prepare("SELECT * FROM announcements WHERE subscription_id = ? AND item_key = ?").get(subscriptionId, String(itemKey)) ?? null;
    },
    saveAnnouncement(subscriptionId, itemKey, { channelId, messageId, contentHash }, createdAt = Date.now()) {
      db.prepare(`
        INSERT INTO announcements (subscription_id, item_key, channel_id, message_id, content_hash, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(subscription_id, item_key) DO UPDATE SET
          channel_id = excluded.channel_id, message_id = excluded.message_id, content_hash = excluded.content_hash
      `).run(subscriptionId, String(itemKey), channelId, messageId, contentHash, createdAt);
    },
    updateAnnouncementHash(subscriptionId, itemKey, contentHash) {
      db.prepare("UPDATE announcements SET content_hash = ? WHERE subscription_id = ? AND item_key = ?").run(contentHash, subscriptionId, String(itemKey));
    },
    listRecentAnnouncements(subscriptionId, since) {
      return db.prepare("SELECT * FROM announcements WHERE subscription_id = ? AND created_at >= ?").all(subscriptionId, since);
    },
    pruneAnnouncements(before) {
      return db.prepare("DELETE FROM announcements WHERE created_at < ?").run(before).changes;
    },
    addDigestItem(subscriptionId, line, createdAt = Date.now()) {
      db.prepare("INSERT INTO digest_items (subscription_id, line, created_at) VALUES (?, ?, ?)").run(subscriptionId, line, createdAt);
    },
    listDigestItems(subscriptionId) {
      return db.prepare("SELECT * FROM digest_items WHERE subscription_id = ? ORDER BY id").all(subscriptionId);
    },
    clearDigestItems(subscriptionId, upToId) {
      db.prepare("DELETE FROM digest_items WHERE subscription_id = ? AND id <= ?").run(subscriptionId, upToId);
    },
    setGuildGitHub(guildId, { installationId, account, connectedBy }, connectedAt = Date.now()) {
      db.prepare(`
        INSERT INTO guild_github (guild_id, installation_id, account, connected_by, connected_at) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(guild_id) DO UPDATE SET installation_id = excluded.installation_id, account = excluded.account,
          connected_by = excluded.connected_by, connected_at = excluded.connected_at
      `).run(guildId, installationId, account ?? null, connectedBy ?? null, connectedAt);
    },
    getGuildGitHub(guildId) {
      return db.prepare("SELECT * FROM guild_github WHERE guild_id = ?").get(guildId) ?? null;
    },
    removeGuildGitHub(guildId) {
      return db.prepare("DELETE FROM guild_github WHERE guild_id = ?").run(guildId).changes;
    },
    saveDashboardSession({ tokenHash, userId, user, accessToken, refreshToken = null, csrf, expiresAt }) {
      db.prepare(`
        INSERT INTO dashboard_sessions (token_hash, user_id, user_json, access_token, refresh_token, csrf, expires_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(token_hash) DO UPDATE SET user_id = excluded.user_id, user_json = excluded.user_json,
          access_token = excluded.access_token, refresh_token = excluded.refresh_token, csrf = excluded.csrf,
          expires_at = excluded.expires_at
      `).run(tokenHash, userId, JSON.stringify(user), accessToken, refreshToken, csrf, expiresAt);
    },
    getDashboardSession(tokenHash) {
      const row = db.prepare("SELECT * FROM dashboard_sessions WHERE token_hash = ?").get(tokenHash);
      if (!row) return null;
      if (row.expires_at < Date.now() && !row.refresh_token) {
        db.prepare("DELETE FROM dashboard_sessions WHERE token_hash = ?").run(tokenHash);
        return null;
      }
      try {
        return {
          userId: row.user_id,
          user: JSON.parse(row.user_json),
          accessToken: row.access_token,
          refreshToken: row.refresh_token,
          csrf: row.csrf,
          expiresAt: row.expires_at,
        };
      } catch {
        return null;
      }
    },
    deleteDashboardSession(tokenHash) {
      db.prepare("DELETE FROM dashboard_sessions WHERE token_hash = ?").run(tokenHash);
    },
    close() {
      db.close();
    },
  };
}

module.exports = { openDatabase, createStore, WATCH_TYPES };

const fs = require("node:fs");
const path = require("node:path");
const Database = require("better-sqlite3");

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
  return db;
}

function createStore(db) {
  const setChannel = db.prepare(`
    INSERT INTO guild_settings (guild_id, channel_id) VALUES (?, ?)
    ON CONFLICT(guild_id) DO UPDATE SET channel_id = excluded.channel_id
  `);
  const addSubscription = db.prepare(`
    INSERT OR IGNORE INTO subscriptions (guild_id, repository, last_release_id)
    VALUES (?, ?, ?)
  `);
  const ensureGuild = db.prepare(`
    INSERT OR IGNORE INTO guild_settings (guild_id, channel_id) VALUES (?, NULL)
  `);
  const removeSubscription = db.prepare(`
    DELETE FROM subscriptions WHERE guild_id = ? AND repository = ?
  `);

  return {
    setChannel(guildId, channelId) {
      setChannel.run(guildId, channelId);
    },
    getChannel(guildId) {
      return db.prepare("SELECT channel_id FROM guild_settings WHERE guild_id = ?")
        .get(guildId)?.channel_id ?? null;
    },
    addSubscription(guildId, repository, lastReleaseId) {
      return db.transaction(() => {
        ensureGuild.run(guildId);
        return addSubscription.run(guildId, repository, lastReleaseId).changes === 1;
      })();
    },
    removeSubscription(guildId, repository) {
      return removeSubscription.run(guildId, repository).changes === 1;
    },
    listSubscriptions(guildId) {
      return db.prepare(`
        SELECT repository, last_release_id
        FROM subscriptions WHERE guild_id = ?
        ORDER BY repository COLLATE NOCASE
      `).all(guildId);
    },
    listAllSubscriptions() {
      return db.prepare(`
        SELECT guild_id, repository, last_release_id
        FROM subscriptions ORDER BY guild_id, repository COLLATE NOCASE
      `).all();
    },
    updateLastRelease(guildId, repository, releaseId) {
      db.prepare(`
        UPDATE subscriptions SET last_release_id = ?
        WHERE guild_id = ? AND repository = ?
      `).run(releaseId, guildId, repository);
    },
    close() {
      db.close();
    },
  };
}

module.exports = { openDatabase, createStore };

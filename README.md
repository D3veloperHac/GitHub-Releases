# GitHub Releases

A Discord bot that watches GitHub repositories and posts new releases as clean embeds in a channel you choose. Repository subscriptions and release checkpoints are stored in SQLite so normal polling and restarts do not repeat announcements.

## Features

- `/repo add`, `/repo remove`, and `/repo list` manage subscriptions for the current server.
- `/channel set` and `/channel show` configure the announcement destination.
- New releases include the repository, tag/version, release notes, publication date, and a direct GitHub link.
- Existing latest releases are recorded when a repository is added, so setup does not announce old releases.
- Uses a persistent SQLite database, disables unsolicited Discord mentions in release notes, and reports repository/API errors without stopping checks for other repositories.
- Supports public and token-accessible private repositories.

## Requirements

- Node.js 22 or newer
- A Discord application and bot, invited to your server with `View Channels`, `Send Messages`, and `Embed Links`
- A GitHub token is optional for public repositories and recommended for GitHub API rate limits. It must have read access to any private repositories being monitored.

## Configure and run

1. In the [Discord Developer Portal](https://discord.com/developers/applications), create an application and bot. Copy the bot token and application ID. Invite the bot with the `bot` and `applications.commands` scopes and the permissions listed above.
2. Copy `.env.example` to `.env` and set `DISCORD_TOKEN` and `DISCORD_CLIENT_ID`. Optionally set `GITHUB_TOKEN`, `DISCORD_GUILD_ID`, `POLL_INTERVAL_SECONDS`, and `DATABASE_PATH`.
3. Install dependencies and start:

   ```sh
   npm ci
   npm start
   ```

The bot registers slash commands at startup. Set `DISCORD_GUILD_ID` during development for immediate server-only command updates; omit it to register commands globally. Keep `.env` and the SQLite database private, and never commit tokens.

## Commands

| Command | Description |
| --- | --- |
| `/channel set channel:#releases` | Set the server's announcement channel |
| `/channel show` | Show the current announcement channel |
| `/repo add repository:owner/name` | Begin monitoring a repository |
| `/repo remove repository:owner/name` | Stop monitoring a repository |
| `/repo list` | List this server's monitored repositories |
| `/announce repository:owner/name [version:v1.2.0]` | Post a release to the announcement channel now (`version` is a tag or `latest`, the default) |

Configuration commands require the Discord **Manage Server** permission. Repositories can be added before setting a channel; pending releases are checked once a channel is configured.

## Docker

Build and run with a persistent data volume so subscriptions and checkpoints survive container replacement:

```sh
docker build -t github-releases .
docker run -d --name github-releases \
  --env-file .env \
  -v github-releases-data:/app/data \
  --restart unless-stopped \
  github-releases
```

Run a single bot instance against a given database. The bot polls every five minutes by default (minimum one minute), checks repositories independently, and advances each release checkpoint only after the announcement is sent.

# GitHub Releases

A Discord bot that watches GitHub repositories and posts new releases as clean embeds in a channel you choose. Repository subscriptions and release checkpoints are stored in SQLite so normal polling and restarts do not repeat announcements.

## Features

- `/repo add`, `/repo remove`, `/repo settings`, and `/repo list` manage subscriptions for the current server, with autocomplete for monitored repositories.
- Watch a repository's **releases**, **deployments** (such as a website going live on GitHub Pages, Vercel, or Netlify), **tags**, and **commits** on a branch. A repository can have several watches, each with its own settings.
- Per-watch options: skip pre-releases, ping a role, and post to a different channel.
- `/channel set` and `/channel show` configure the server's default announcement destination. In Announcement channels, posts are published automatically to following servers.
- Announcements use Discord's newer message layout (Components V2): a colored container with the repository, a linked title, release notes, a "View on GitHub" button, and download buttons for release files.
- `/announce` posts a release, tag, commit or deployment on demand; `/status` shows when each repository was last checked and any errors.
- Existing latest releases are recorded when a repository is added, so setup does not announce old releases.
- Uses a persistent SQLite database, disables unsolicited Discord mentions in release notes, and reports repository/API errors without stopping checks for other repositories.
- Supports public and token-accessible private repositories.
- Each repository is checked on GitHub once per check, however many servers watch it.
- When the bot is removed from a server (including while it was offline), that server's settings and repositories are deleted.

## Requirements

- Node.js 22 or newer
- A Discord application and bot, invited to your server with `View Channels`, `Send Messages`, and `Embed Links`. The "Add to your server" button in `/help` also asks for `Mention @everyone, @here, and All Roles`, so role pings work for roles that aren't set as mentionable.
- A GitHub token is optional for public repositories and recommended for GitHub API rate limits. It must have read access to any private repositories being monitored. Use a fine-grained token that expires within a year: some organizations refuse fine-grained tokens with a longer lifetime (or no expiry), even for their public repositories.

## Configure and run

1. In the [Discord Developer Portal](https://discord.com/developers/applications), create an application and bot. Copy the bot token and application ID. Invite the bot with the `bot` and `applications.commands` scopes and the permissions listed above.
2. Copy `.env.example` to `.env` and set `DISCORD_TOKEN` and `DISCORD_CLIENT_ID`. Optionally set `GITHUB_TOKEN`, `PRIVATE_REPO_SERVERS` (comma-separated server IDs allowed to watch private repositories the token can see; all other servers can only watch public ones), `DISCORD_GUILD_ID`, `SUPPORT_SERVER_URL` (a Discord invite link, shown as a "Join support server" button in `/help`), `DISCORDBOTLIST_TOKEN` (shows the command list and server count on discordbotlist.com), `PUBLIC_PAGE` (a public page about the bot at `/`, on by default when the host gives a port; set to `false` to turn off), `DASHBOARD_PASSWORD` (a private dashboard at `/admin`), `DISCORDBOTLIST_WEBHOOK_SECRET` and `VOTE_CHANNEL_ID` (thank discordbotlist.com voters at `/votes/discordbotlist`; the web server uses `WEB_PORT`, else `SERVER_PORT`, else 3000), `POLL_INTERVAL_SECONDS`, and `DATABASE_PATH`.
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
| `/repo add repository:owner/name [watch] [branch] [environment] [channel] [ping_role] [prereleases]` | Start watching a repository. Leave out `watch` to tick several watches at once from a menu |
| `/repo settings repository:owner/name [watch] [branch] [environment] [channel] [ping_role] [prereleases] [reset]` | Change a repository's settings, or show them when no options are given |
| `/repo remove repository:owner/name [watch]` | Stop watching a repository, or just one of its watches |
| `/repo list` | List this server's monitored repositories and their settings |
| `/announce repository:owner/name [watch] [version] [prereleases] [ping_role]` | Post now. `watch` picks a release (default), tag, the latest commit, or the latest successful deployment. `version` is a release or tag name, or `latest` (the default); `latest` skips pre-releases unless `prereleases` is true |
| `/help` | Show what the bot does, its commands (clickable), and buttons to add the bot or join the support server. Anyone can use it |
| `/status` | Show check timing, GitHub token status, and each repository's last check and error |

Options:

- `watch`: `Releases`, `Deployments (website updates)`, `Tags`, or `Commits`. In `/repo add`, leave it out to pick several from a menu (the same channel, ping role and settings apply to each), or run `/repo add` again later to add more; each watch has its own channel, ping role, and settings. In `/repo settings` and `/repo remove`, `watch` picks which watch to change or remove (`/repo remove` without it removes all of them). Adding a watch, or changing its branch or environment, records the current state as the starting point, so nothing old is announced. Watching both releases and tags announces each version twice.
- `environment`: for a deployments watch, only announce deployments to this environment (for example `production` or `github-pages`). Deployments are announced once they succeed; failed deployments, and ones replaced before finishing, are skipped.
- `branch`: the branch to watch in `Commits` mode (default: the repository's default branch). New commits are posted as one summary per check with a compare link.
- `channel`: post this repository's announcements in a different channel than the server's default.
- `ping_role`: a role to ping with each announcement. Other mentions in release notes are always blocked.
- `prereleases`: set to `False` to skip pre-releases such as betas. Drafts are never announced.
- `reset`: clear the per-repository channel or ping role.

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

## Legal

- [Terms of Service](TERMS.md)
- [Privacy Policy](PRIVACY.md)

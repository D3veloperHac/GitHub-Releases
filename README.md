# GitHub Releases

[![Tests](https://github.com/D3veloperHac/GitHub-Releases/actions/workflows/test.yml/badge.svg)](https://github.com/D3veloperHac/GitHub-Releases/actions/workflows/test.yml)

A Discord bot that watches GitHub repositories and posts new releases as clean embeds in a channel you choose. Repository subscriptions and release checkpoints are stored in SQLite so restarts, polling, and webhooks do not repeat announcements.

## Where the code lives

- `src/index.js` starts the bot.
- `src/bot/` slash commands (`commands.js` defines them, `handler.js` runs them), polling, announcement text, broadcasts and the welcome message.
- `src/github/` the GitHub API client, the GitHub App, and incoming webhooks.
- `src/db.js` is the SQLite store.
- `src/http.js` is the one web server.
- `src/site/` is the public website.
- `src/dashboard/` is the dashboard for server managers, at `/dashboard`.
- `src/admin/` is the owner's dashboard, at `/admin`.

## Features

- `/repo add`, `/repo remove`, `/repo settings`, `/repo pause`, `/repo resume`, and `/repo list` manage subscriptions for the current server, with autocomplete for monitored repositories.
- A web dashboard where server managers sign in with Discord and do the same from the browser: add repositories, change every watch setting, and choose the channel, bot updates and GitHub connection.
- Watch a repository's **releases**, **deployments** (such as a website going live on GitHub Pages, Vercel, or Netlify), **tags**, **commits** on a branch, new **issues**, merged **pull requests**, and **star milestones** (sent by DM). A repository can have several watches, each with its own settings.
- Per-watch options: skip pre-releases, ping a role, post to a different channel or by DM, filters (tag patterns like `v*`, issue/PR labels, skip bots and `[skip ci]`/`chore:` commits, releases only with files), a discussion thread under each announcement, a daily or weekly digest instead of one post per item, and a custom colour, title and notes length.
- When a release's notes or files change within a week of being announced, the announcement is edited to match.
- The bot's owner can send occasional updates (a normal message or an embed) to every server: to the server owners' DMs or to each announcement channel, with `/broadcast` or from the admin dashboard. Servers choose where they get them, or turn them off, with `/channel updates`.
- `/latest` lets anyone see a repository's latest release with download buttons, visible only to them.
- `/github connect` lets each server connect its own GitHub (through a GitHub App), so it can watch its own private repositories without access to anyone else's.
- `/channel set` and `/channel show` configure the server's default announcement destination. In Announcement channels, posts are published automatically to following servers.
- Announcements use Discord's newer message layout (Components V2): a colored container with the repository, a linked title, release notes, a "View on GitHub" button, and download buttons for release files.
- `/announce` posts a release, tag, commit or deployment on demand; `/status` shows when each repository was last checked and any errors.
- Existing latest releases are recorded when a repository is added, so setup does not announce old releases.
- Uses a persistent SQLite database, disables unsolicited Discord mentions in release notes, and reports repository/API errors without stopping checks for other repositories.
- Supports public and token-accessible private repositories.
- Each repository is checked on GitHub once per check, however many servers watch it. Different repositories are checked a few at a time, and a check stops short of using up GitHub's rate limit.
- With a webhook (optional, see below), a change is checked within seconds. The regular check still runs, so a missed notification is caught on the next poll.
- When the bot is removed from a server (including while it was offline), that server's settings and repositories are deleted.

## Requirements

- Node.js 22 or newer
- A Discord application and bot, invited to your server with `View Channels`, `Send Messages`, and `Embed Links`. The "Add to your server" button in `/help` also asks for `Mention @everyone, @here, and All Roles`, so role pings work for roles that aren't set as mentionable.
- A GitHub token is optional for public repositories and recommended for GitHub API rate limits. It must have read access to any private repositories being monitored. Use a fine-grained token that expires within a year: some organizations refuse fine-grained tokens with a longer lifetime (or no expiry), even for their public repositories.

## Configure and run

1. In the [Discord Developer Portal](https://discord.com/developers/applications), create an application and bot. Copy the bot token and application ID. Invite the bot with the `bot` and `applications.commands` scopes and the permissions listed above.
2. Copy `.env.example` to `.env` and set `DISCORD_TOKEN` and `DISCORD_CLIENT_ID`. Optionally set `GITHUB_TOKEN`, `GITHUB_WEBHOOK_SECRET` (instant delivery, see below), `PRIVATE_REPO_SERVERS` (comma-separated server IDs allowed to watch private repositories the token can see; all other servers can only watch public ones), `DISCORD_GUILD_ID`, `SUPPORT_SERVER_URL` (a Discord invite link, shown as a "Join support server" button in `/help`), `DISCORDBOTLIST_TOKEN` (shows the command list and server count on discordbotlist.com), `PUBLIC_PAGE` (the public website, see below; on by default when the host gives a port, set to `false` to turn off), `DISCORD_CLIENT_SECRET` (the dashboard for server managers at `/dashboard`, see below), `DASHBOARD_PASSWORD` (the admin dashboard at `/admin`, see below), `DISCORDBOTLIST_WEBHOOK_SECRET` and `VOTE_CHANNEL_ID` (thank discordbotlist.com voters at `/votes/discordbotlist`; the web server uses `WEB_PORT`, else `SERVER_PORT`, else 3000), `POLL_INTERVAL_SECONDS`, and `DATABASE_PATH`.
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
| `/channel updates send_to:` | Choose where news about the bot itself goes: the owner's DMs, the announcement channel, or off |
| `/repo add repository:owner/name [watch] [branch] [environment] [channel] [ping_role] [prereleases]` | Start watching a repository. Leave out `watch` to tick several watches at once from a menu |
| `/repo settings repository:owner/name [watch] [branch] [environment] [channel] [ping_role] [prereleases] [filter] [skip_bots] [files_only] [threads] [dm] [digest] [color] [notes] [title] [reset]` | Change a repository's settings, or show them when no options are given |
| `/repo remove repository:owner/name [watch]` | Stop watching a repository, or just one of its watches |
| `/repo pause repository:owner/name [watch]` | Stop posting without deleting the watch. Leave out `watch` to pause every watch of the repository |
| `/repo resume repository:owner/name [watch]` | Start posting again. The next check posts what happened while it was paused |
| `/repo list` | List this server's monitored repositories and their settings |
| `/announce repository:owner/name [watch] [version] [prereleases] [ping_role]` | Post now. `watch` picks a release (default), tag, the latest commit, or the latest successful deployment. `version` is a release or tag name, or `latest` (the default); `latest` skips pre-releases unless `prereleases` is true |
| `/latest repository:owner/name [prereleases]` | Show the latest release with download buttons, only to you. Anyone can use it |
| `/github connect` / `status` / `disconnect` | Connect this server's own GitHub account or organization for private repositories |
| `/help` | Show what the bot does, its commands (clickable), and buttons to add the bot or join the support server. Anyone can use it |
| `/status` | Show check timing, GitHub token status, and each repository's last check and error |

Options:

- `watch`: `Releases`, `Deployments (website updates)`, `Tags`, or `Commits`. In `/repo add`, leave it out to pick several from a menu (the same channel, ping role and settings apply to each), or run `/repo add` again later to add more; each watch has its own channel, ping role, and settings. In `/repo settings` and `/repo remove`, `watch` picks which watch to change or remove (`/repo remove` without it removes all of them). Adding a watch, or changing its branch or environment, records the current state as the starting point, so nothing old is announced. Watching both releases and tags announces each version twice.
- `environment`: for a deployments watch, only announce deployments to this environment (for example `production` or `github-pages`). Deployments are announced once they succeed; failed deployments, and ones replaced before finishing, are skipped.
- `branch`: the branch to watch in `Commits` mode (default: the repository's default branch). New commits are posted as one summary per check with a compare link.
- `channel`: post this repository's announcements in a different channel than the server's default.
- `ping_role`: a role to ping with each announcement. Other mentions in release notes are always blocked.
- `prereleases`: set to `False` to skip pre-releases such as betas. Drafts are never announced.
- `filter`: for releases and tags, tag patterns such as `v*` or `v*, stable-*` (`*` and `?` wildcards). For issues and pull requests, label names; only items with one of them are announced.
- `skip_bots`: skip commits, issues and pull requests from bots, and commits marked `[skip ci]` or starting with `chore:`.
- `files_only`: only announce releases with files to download. A release without files is retried for an hour, since files are often uploaded right after publishing.
- `threads`: open a discussion thread under each announcement (needs the **Create Public Threads** permission).
- `dm`: send this watch's announcements to you by direct message instead of a channel. Star milestone watches use DMs by default.
- `digest`: `Daily` or `Weekly` posts one summary instead of each commit, tag, issue or pull request.
- `color`, `notes`, `title`: the accent colour (hex), how much of the release notes to show (`Full`, `Short`, `Hidden`), and a release title template using `{repo}`, `{version}` and `{name}`.
- `reset`: clear the per-repository channel, ping role, filter, colour or title.

Configuration commands require the Discord **Manage Server** permission. Repositories can be added before setting a channel; pending releases are checked once a channel is configured.

## Sending bot updates (owner only)

Set `BOT_OWNER_IDS` to your Discord user ID (the application's owner is always allowed) and `OWNER_GUILD_ID` to your own server's ID. Then:

- **In Discord:** `/broadcast send_to:… style:…` in your server opens a form for the title, message (several lines, Markdown), colour and image. You get a preview and buttons to send a test to yourself, send it, or cancel. Nobody else can see the command.
- **On the admin dashboard:** open **Updates**, write the message (the preview shows roughly how it looks in Discord), send a test, then tick "I'm sure" and send.

Each server gets one copy; a person who owns several servers gets one DM. When a server has no announcement channel, its owner gets a DM instead. Messages are sent about one per second, never ping anyone, and end with a note on how to turn them off. Use this rarely: mass DMs that people didn't ask for can get a bot flagged by Discord.

## Public website

When the host gives the bot a web port, it serves a small website (turn it off with `PUBLIC_PAGE=false`):

- `/`: what the bot does, live numbers (servers, repositories, announcements this week, uptime), a chart of the last 14 days, features, setup steps, commands and a FAQ, with an "Add to Discord" button. It never shows server names, repositories or IDs.
- `/install`: the page Discord's **Add App** button should open. It explains the permissions, then continues to Discord's own screen to pick the server. In the Developer Portal, open **Installation**, set **Install Link** to **Custom URL**, and use `https://<your PUBLIC_URL>/install` (for example `https://your-bot.apps.bot-hosting.cloud/install`). A `?guild_id=` on that address pre-selects one server.
- `/terms` and `/privacy`: `TERMS.md` and `PRIVACY.md` as web pages. Use these as the Terms of Service and Privacy Policy links in the Discord Developer Portal and on bot lists.
- `/robots.txt` keeps search engines out of `/admin` and `/dashboard`.

Set `PUBLIC_URL` to the site's address (for example `https://your-bot.apps.bot-hosting.cloud`) so links shared on Discord and elsewhere point there.

## Dashboard for server managers

At `/dashboard`, anyone with the **Manage Server** permission signs in with Discord and sets the bot up for their servers from the browser:

- **Your servers:** the servers you can manage. Servers without the bot get an "Add" button that invites it straight to that server.
- **A server:** its watched repositories, an "Add a repository" form (pick several kinds at once, a channel, a ping role, branch, environment and pre-releases), the announcement channel, where bot updates go, and its GitHub connection (connect, change or disconnect).
- **A watch:** every `/repo settings` option: channel, ping role, DM, thread, branch or environment, filter, pre-releases, files only, skip bots, digest, notes, colour and title. Pause or resume it, or remove it.

It uses the same checks as the slash commands. Before showing or changing a server, the bot asks Discord itself whether you have Manage Server there (Discord's server list alone isn't trusted), and asks again for every change. You can only pick channels you can see and post in, and roles you're allowed to ping. Forms only work from the dashboard itself.

To turn it on:

1. In the [Discord Developer Portal](https://discord.com/developers/applications), open your application → **OAuth2**:
   - Under **Redirects**, add `PUBLIC_URL/dashboard/callback`, for example `https://your-bot.apps.bot-hosting.cloud/dashboard/callback`.
   - Copy the **Client Secret** (reset it if you can't see it).
2. Set `DISCORD_CLIENT_SECRET` to that secret, and `PUBLIC_URL` to the bot's web address.
3. Restart the bot. The site's top bar then shows a **Dashboard** button.

Sign-ins ask only for the `identify` and `guilds` scopes (your username, avatar and server list). The sign-in is stored, so it stays after a restart until it expires or they sign out; signing out revokes the Discord token.

## Admin dashboard

Set `DASHBOARD_PASSWORD` (at least 16 random characters) and open `/admin` on the bot's web address, for example `https://your-bot.apps.bot-hosting.cloud/admin`. Sign in with the password; the session lasts 7 days on that browser, and 10 wrong passwords lock that address out for 15 minutes.

- **Overview:** servers, repositories, failing watches, announcements, GitHub API requests left and the last check, a chart of the last 14 days, recent activity, and what needs attention.
- **Servers:** every server with its watches, channel, update setting and GitHub connection. Open one to see its watches and activity, disconnect its GitHub, or make the bot leave it.
- **Watches:** every watch, with search and filters by type or failing. Remove a watch from here.
- **Activity:** announcements, errors, joins and leaves, and sent updates from the last 30 days.
- **Updates:** send a bot update to every server (see above) and see the ones already sent.
- **Logs:** the bot's console, live, with search and level filters.
- **System:** health, versions, memory, and which settings are on.

"Check now" checks every watch right away. Forms only work from the dashboard itself, so another site can't make your browser use it.

## Per-server GitHub connections (optional)

Servers can connect their own GitHub so they can watch their private repositories. The bot then uses that server's GitHub App installation for all of its watches, which can only see the repositories its owner chose.

1. Create a GitHub App (GitHub → Settings → Developer settings → GitHub Apps → New GitHub App):
   - **Callback URL**: `PUBLIC_URL/github/setup` (for example `https://your-bot.apps.bot-hosting.cloud/github/setup`), and turn on **Request user authorization (OAuth) during installation**.
   - Turn off **Webhook**.
   - **Repository permissions** (read-only): Contents, Metadata, Issues, Pull requests, Deployments.
   - **Where can this GitHub App be installed?** Any account.
2. Generate a private key and a client secret, then set `GITHUB_APP_ID`, `GITHUB_APP_SLUG` (the app's URL name), `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`, `GITHUB_APP_PRIVATE_KEY` (the `.pem` contents, with newlines as `\n`, or base64) or `GITHUB_APP_PRIVATE_KEY_PATH`, and `PUBLIC_URL` (the address of the bot's web server).
3. In Discord, run `/github connect`, install the app, and sign in when GitHub asks. Signing in proves that you can access that installation, so nobody can connect someone else's.

## Instant delivery (optional)

Polling is the backup: every repository is still checked on `POLL_INTERVAL_SECONDS` (five minutes by default). To post within seconds, set `GITHUB_WEBHOOK_SECRET` to at least 16 random characters and give GitHub this address:

`PUBLIC_URL/github/webhook`

Use content type **application/json**, the same secret, and these events: **Releases**, **Deployments**, **Deployment statuses**, **Branch or tag creation**, **Pushes**, **Issues**, **Pull requests**, and **Stars**.

Either place works:

- **GitHub App** (recommended if you already use `/github connect`): the app's webhook settings. One webhook covers every installation.
- **One repository**: its own webhook. Only watches that already exist are checked. A delivery cannot add a repository, and private repositories still follow the rules above.

GitHub signs every delivery (`X-Hub-Signature-256`). A wrong secret is rejected. The body is not stored. A burst of events for the same watch becomes one check, and that check uses the same filters, digests, and checkpoints as polling, so nothing is announced twice. `/status` says when webhooks are on.

Several repositories are checked at once. If fewer than 50 GitHub requests are left in the current hour, the rest of that check waits for the next one instead of running into the limit.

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

Run a single bot instance against a given database. The image includes the Terms and Privacy pages. The bot polls every five minutes by default (minimum one minute), checks several repositories at a time, and accepts GitHub webhooks when `GITHUB_WEBHOOK_SECRET` is set. It advances each checkpoint only after that item has been handled, so a restart does not repeat announcements.

## Legal

- [Terms of Service](TERMS.md)
- [Privacy Policy](PRIVACY.md)

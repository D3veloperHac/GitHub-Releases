# Privacy Policy

_Last updated: December 28, 2026_

This Privacy Policy explains what information the **GitHub Releases** Discord bot (“the bot”) collects, how it is used, and how you can have it deleted. The bot is operated by the owner of the [D3veloperHac/github-releases](https://github.com/D3veloperHac/github-releases) repository (“we”, “us”).

## What we store

The bot stores only what it needs to post announcements. For each Discord server (“server”) that uses it:

| Data | Why |
| --- | --- |
| Server ID | To keep each server's settings separate |
| Announcement channel IDs | To know where to post |
| Role IDs chosen with `ping_role` | To ping that role in announcements |
| GitHub repository names, and the watch mode and branch chosen for each | To know what to check |
| The last release, tag, or commit already announced | To avoid announcing the same thing twice |
| The time of the last check and the last error, if any | To show in `/status` |
| Where the server wants bot updates (`/channel updates`) | To send occasional news about the bot to the right place, or not at all |
| The Discord user ID of whoever added a watch or turned on `dm` | To send that watch's direct messages (such as star milestones) |
| IDs of announcement messages from the last 7 days | To edit an announcement when its release notes or files change |
| Queued digest lines (titles and links of commits, tags, issues, pull requests) | To post the daily or weekly digest; deleted once posted |
| For servers that use `/github connect`: the GitHub App installation ID, the GitHub account name, and the Discord user ID of who connected it | To check that server's repositories with its own GitHub access |
| An activity log for the last 30 days: what was announced (repository, kind, and a version, `#number`, or count, never titles or text), when a watch stopped or started working, and when the bot joined the server | For the bot owner's dashboard, to spot problems; entries are deleted after 30 days |

## Signing in to the dashboard

If you sign in to the dashboard (`/dashboard` on the bot's website) with Discord, Discord shares your user ID, username, display name, avatar, and the list of servers you're in with your permissions there (the `identify` and `guilds` scopes). The bot also receives a sign-in token from Discord.

- These are kept **in memory only**, while you're signed in (at most 7 days, or until the bot restarts). They are never written to the database or the logs.
- The server list is only used to show which of your servers you can manage. Before showing or changing a server's settings, the bot asks Discord directly whether you have the Manage Server permission there.
- Signing out deletes them and revokes the token.
- Changes you make in the dashboard are stored like the same changes made with slash commands (see the table above), including your user ID when you add a watch or turn on `dm`.

## What we don't store

- We do **not** store message content, usernames, or member lists, and no user IDs other than those listed above. Dashboard sign-ins are only kept in memory (see above).
- We do **not** store GitHub webhook deliveries. When instant delivery is turned on, GitHub sends a short notice that a watched repository changed. The bot uses it to check that repository and then discards the notice.
- We do **not** store GitHub passwords or tokens. The GitHub sign-in during `/github connect` is only used once, to check you can access the installation, and is then revoked.
- We do **not** read messages. The bot only receives slash commands and button clicks you send to it, and does not request the Message Content, Server Members, or Presence intents.
- We do **not** sell, rent, or share data for advertising.

## How data is used

Stored data is used only to run the bot's features: checking the configured GitHub repositories and posting announcements in the configured channels.

## Third parties

- **GitHub:** the bot requests public information about the configured repositories (releases, tags, commits, and the other watched events) from the GitHub API. When instant delivery is on, GitHub also sends a notice that a watched repository changed; that notice is not stored. No Discord data is sent to GitHub.
- **Discord:** the bot runs on Discord, and Discord's own [Privacy Policy](https://discord.com/privacy) applies to your use of Discord.
- **Hosting:** the bot and its database run on a hosting provider (currently Bot-Hosting.net), which stores the data listed above on our behalf.

## How long we keep data

- Data is kept while the bot is in your server.
- When the bot is removed from a server, all data for that server is **deleted automatically**. This includes removals that happen while the bot is offline: they are cleaned up the next time it starts. The only thing kept is one line in the activity log saying the bot left, with the server's name and ID, which is deleted after 30 days.
- Activity log entries are deleted after 30 days.
- Removing a repository with `/repo remove` deletes that repository's data for your server immediately.

## Your choices and deletion

- Server managers can view the stored repository settings with `/repo list` and `/status` or on the dashboard, change them with `/repo settings` or the dashboard, and delete them with `/repo remove` or the dashboard.
- To delete all data for a server, remove the bot from the server.
- For any other request, including access or deletion requests, contact us through the support server linked from the bot's `/help` command, or by opening an issue on the [GitHub repository](https://github.com/D3veloperHac/github-releases/issues).

## Security

The data is stored in a database on the hosting provider and is accessible only to the bot and its operator. Bot and GitHub access tokens are kept private and are never shared.

## Children

The bot is meant for use on Discord, which requires users to meet its minimum age. We do not knowingly collect information about children.

## Changes

We may update this policy. Changes are published in this file, with the date at the top updated. Continuing to use the bot after a change means you accept the updated policy.

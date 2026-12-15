const MAX_DESCRIPTION_LENGTH = 4096;
const MAX_BUTTON_LABEL = 80;
const MAX_BUTTON_URL = 512;
const MAX_ASSET_BUTTONS = 9; // 2 rows of 5 buttons, minus "View on GitHub"
const MAX_COMMIT_LINES = 10;

const COLORS = {
  release: 0x2da44e,
  prerelease: 0xd29922,
  tag: 0x8250df,
  commits: 0x0969da,
};

function truncate(text, maximum) {
  if (text.length <= maximum) {
    return text;
  }
  return `${text.slice(0, maximum - 1)}…`;
}

function timestamp(isoDate) {
  const time = Date.parse(isoDate ?? "");
  return Number.isNaN(time) ? "Unknown" : `<t:${Math.floor(time / 1000)}:F>`;
}

function linkButton(label, url) {
  if (typeof url !== "string" || !url.startsWith("https://") || url.length > MAX_BUTTON_URL) {
    return null;
  }
  return { type: 2, style: 5, label: truncate(label, MAX_BUTTON_LABEL), url };
}

/** Splits buttons into Discord action rows of at most 5. */
function toRows(buttons) {
  const rows = [];
  const usable = buttons.filter(Boolean);
  for (let index = 0; index < usable.length; index += 5) {
    rows.push({ type: 1, components: usable.slice(index, index + 5) });
  }
  return rows;
}

/** Adds an optional role ping while blocking any other mentions. */
function withPing(message, pingRoleId) {
  if (!pingRoleId) {
    return { ...message, allowedMentions: { parse: [] } };
  }
  return {
    ...message,
    content: `<@&${pingRoleId}>`,
    allowedMentions: { parse: [], roles: [pingRoleId] },
  };
}

function createReleaseEmbed(repository, release) {
  const notes = release.body?.trim() || "No release notes were provided.";
  const version = release.tag_name || "Untagged release";
  const fields = [
    { name: "Repository", value: repository, inline: true },
    { name: "Version", value: truncate(version, 1024), inline: true },
    { name: "Published", value: timestamp(release.published_at || release.created_at), inline: true },
  ];

  const assets = Array.isArray(release.assets) ? release.assets : [];
  if (assets.length > MAX_ASSET_BUTTONS) {
    fields.push({
      name: "Downloads",
      value: `${assets.length} files. The first ${MAX_ASSET_BUTTONS} are linked below; see GitHub for the rest.`,
    });
  }

  return {
    color: release.prerelease ? COLORS.prerelease : COLORS.release,
    title: truncate(`${repository} ${version}${release.prerelease ? " (pre-release)" : ""}`, 256),
    url: release.html_url,
    description: truncate(notes, MAX_DESCRIPTION_LENGTH),
    fields,
    footer: { text: "GitHub Releases" },
  };
}

function createReleaseMessage(repository, release, { pingRoleId = null } = {}) {
  const assets = Array.isArray(release.assets) ? release.assets : [];
  const buttons = [
    linkButton("View on GitHub", release.html_url),
    ...assets.slice(0, MAX_ASSET_BUTTONS).map((asset) => linkButton(`⬇ ${asset.name}`, asset.browser_download_url)),
  ];
  return withPing({
    embeds: [createReleaseEmbed(repository, release)],
    components: toRows(buttons),
  }, pingRoleId);
}

function createTagMessage(repository, tag, { pingRoleId = null } = {}) {
  const name = tag.name;
  const encoded = encodeURIComponent(name);
  const treeUrl = `https://github.com/${repository}/tree/${encoded}`;
  const sha = tag.commit?.sha;
  return withPing({
    embeds: [{
      color: COLORS.tag,
      title: truncate(`${repository} ${name}`, 256),
      url: treeUrl,
      description: `New tag **${truncate(name, 200)}** was pushed.`,
      fields: [
        { name: "Repository", value: repository, inline: true },
        { name: "Tag", value: truncate(name, 1024), inline: true },
        ...(sha ? [{ name: "Commit", value: `[\`${sha.slice(0, 7)}\`](https://github.com/${repository}/commit/${sha})`, inline: true }] : []),
      ],
      footer: { text: "GitHub Tags" },
    }],
    components: toRows([
      linkButton("View on GitHub", treeUrl),
      linkButton("⬇ Source (.zip)", `https://github.com/${repository}/archive/refs/tags/${encoded}.zip`),
    ]),
  }, pingRoleId);
}

/**
 * One message summarising new commits (newest first). `previousSha` enables a
 * "Compare changes" link; `incomplete` means more commits arrived than GitHub
 * returned in one page.
 */
function createCommitsMessage(repository, branch, commits, { previousSha = null, incomplete = false, pingRoleId = null } = {}) {
  const count = commits.length;
  const lines = commits.slice(0, MAX_COMMIT_LINES).map((commit) => {
    const message = (commit.commit?.message ?? "").split("\n")[0] || "(no message)";
    const author = commit.author?.login ?? commit.commit?.author?.name ?? "unknown";
    return `[\`${commit.sha.slice(0, 7)}\`](${commit.html_url}) ${truncate(message, 100)} — ${truncate(author, 40)}`;
  });
  if (count > MAX_COMMIT_LINES) {
    lines.push(`…and ${count - MAX_COMMIT_LINES}${incomplete ? "+" : ""} more`);
  }

  const newest = commits[0];
  const branchLabel = branch || "default branch";
  const compareUrl = previousSha && !incomplete
    ? `https://github.com/${repository}/compare/${previousSha}...${newest.sha}`
    : null;

  return withPing({
    embeds: [{
      color: COLORS.commits,
      title: truncate(`${repository}: ${count}${incomplete ? "+" : ""} new commit${count === 1 ? "" : "s"} on ${branchLabel}`, 256),
      url: compareUrl ?? newest.html_url,
      description: truncate(lines.join("\n"), MAX_DESCRIPTION_LENGTH),
      footer: { text: "GitHub Commits" },
      timestamp: newest.commit?.committer?.date ?? undefined,
    }],
    components: toRows([
      compareUrl ? linkButton("Compare changes", compareUrl) : null,
      linkButton("Latest commit", newest.html_url),
    ]),
  }, pingRoleId);
}

module.exports = {
  createReleaseEmbed,
  createReleaseMessage,
  createTagMessage,
  createCommitsMessage,
};

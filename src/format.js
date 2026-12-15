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

function linkButton(label, url, emoji = null) {
  if (typeof url !== "string" || !url.startsWith("https://") || url.length > MAX_BUTTON_URL) {
    return null;
  }
  const button = { type: 2, style: 5, label: truncate(label, MAX_BUTTON_LABEL), url };
  if (emoji) {
    button.emoji = { name: emoji };
  }
  return button;
}

// File types, checked in order. `rank` puts installers first and
// checksums/signatures last.
const ASSET_KINDS = [
  { pattern: /\.(sha\d*|sha\d+sum|md5|asc|sig|minisig|pem|sbom|spdx|intoto\.jsonl)$|checksums?|sums\.txt$/i, emoji: "🔐", rank: 9 },
  { pattern: /\.(apk|aab)$/i, emoji: "🤖", rank: 1 },
  { pattern: /\.ipa$/i, emoji: "📱", rank: 1 },
  { pattern: /\.(exe|msi|msix|appx|appinstaller)$/i, emoji: "🪟", rank: 1 },
  { pattern: /\.(dmg|pkg)$/i, emoji: "🍎", rank: 1 },
  { pattern: /\.(deb|rpm|appimage|flatpak|snap|apk\.tar\.gz)$/i, emoji: "🐧", rank: 1 },
  { pattern: /\.(jar|vsix|crx|xpi|whl|nupkg|gem)$/i, emoji: "📦", rank: 2 },
  { pattern: /\.(zip|7z|rar|tar|tgz|gz|bz2|xz|zst)$/i, emoji: "🗜️", rank: 3 },
];

function assetKind(name) {
  return ASSET_KINDS.find((kind) => kind.pattern.test(name)) ?? { emoji: "📄", rank: 4 };
}

function formatSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return null;
  }
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 100 || unit === 0 ? Math.round(value) : Number(value.toFixed(1))} ${units[unit]}`;
}

/** Shortens long file names in the middle so the extension stays visible. */
function shortenName(name, maximum) {
  if (name.length <= maximum) {
    return name;
  }
  const extension = name.match(/(\.[A-Za-z0-9]{1,10}){1,2}$/)?.[0] ?? "";
  const keep = Math.max(maximum - extension.length - 1, 8);
  return `${name.slice(0, keep)}…${extension}`;
}

function assetButton(asset) {
  const size = formatSize(asset.size);
  const suffix = size ? ` · ${size}` : "";
  const name = shortenName(asset.name, MAX_BUTTON_LABEL - suffix.length);
  return linkButton(`${name}${suffix}`, asset.browser_download_url, assetKind(asset.name).emoji);
}

/** Installers first, checksums last; otherwise GitHub's order. */
function sortAssets(assets) {
  return assets
    .map((asset, index) => ({ asset, index, rank: assetKind(asset.name).rank }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ asset }) => asset);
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
  const assets = sortAssets(Array.isArray(release.assets) ? release.assets : []);
  const buttons = [
    linkButton("View on GitHub", release.html_url, "🔗"),
    ...assets.slice(0, MAX_ASSET_BUTTONS).map(assetButton),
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
      linkButton("View on GitHub", treeUrl, "🔗"),
      linkButton("Source code (.zip)", `https://github.com/${repository}/archive/refs/tags/${encoded}.zip`, "🗜️"),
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
      compareUrl ? linkButton("Compare changes", compareUrl, "🔀") : null,
      linkButton("Latest commit", newest.html_url, "🔗"),
    ]),
  }, pingRoleId);
}

module.exports = {
  createReleaseEmbed,
  createReleaseMessage,
  createTagMessage,
  createCommitsMessage,
};

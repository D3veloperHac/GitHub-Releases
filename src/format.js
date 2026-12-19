const MAX_BUTTON_LABEL = 80;
const MAX_BUTTON_URL = 512;
const MAX_ASSET_BUTTONS = 9; // 2 rows of 5 buttons, minus "View on GitHub"
const MAX_COMMIT_LINES = 10;

const COLORS = {
  release: 0x2da44e,
  prerelease: 0xd29922,
  tag: 0x8250df,
  commits: 0x0969da,
  deployment: 0x1b7c83,
  issue: 0x1f883d,
  pull: 0x8250df,
  stars: 0xbf8700,
  digest: 0x0969da,
};

/** Fills {repo}, {version} and {name} in a custom title. */
function fillTitle(template, values) {
  return template.replace(/\{(repo|version|name)\}/g, (_, key) => values[key] ?? "");
}

/** Release notes cut to the first few lines, for the "short" notes style. */
function shortNotes(notes) {
  const lines = notes.split("\n").filter((line) => line.trim());
  const short = lines.slice(0, 6).join("\n");
  return truncate(short, 600) + (lines.length > 6 ? "\n-# …see the full notes on GitHub" : "");
}

/** Uses a server's custom colour (from /repo settings) when one is set. */
function pickColor(style, fallback) {
  return Number.isInteger(style?.color) ? style.color : fallback;
}

function truncate(text, maximum) {
  if (text.length <= maximum) {
    return text;
  }
  return `${text.slice(0, maximum - 1)}…`;
}

function linkButton(label, url) {
  if (typeof url !== "string" || !url.startsWith("https://") || url.length > MAX_BUTTON_URL) {
    return null;
  }
  return { type: 2, style: 5, label: truncate(label, MAX_BUTTON_LABEL), url };
}

// File types, checked in order. `rank` puts installers first and
// checksums/signatures last.
const ASSET_KINDS = [
  { pattern: /\.(sha\d*|sha\d+sum|md5|asc|sig|minisig|pem|sbom|spdx|intoto\.jsonl)$|checksums?|sums\.txt$/i, rank: 9 },
  { pattern: /\.(apk|aab)$/i, rank: 1 },
  { pattern: /\.ipa$/i, rank: 1 },
  { pattern: /\.(exe|msi|msix|appx|appinstaller)$/i, rank: 1 },
  { pattern: /\.(dmg|pkg)$/i, rank: 1 },
  { pattern: /\.(deb|rpm|appimage|flatpak|snap|apk\.tar\.gz)$/i, rank: 1 },
  { pattern: /\.(jar|vsix|crx|xpi|whl|nupkg|gem)$/i, rank: 2 },
  { pattern: /\.(zip|7z|rar|tar|tgz|gz|bz2|xz|zst)$/i, rank: 3 },
];

function assetKind(name) {
  return ASSET_KINDS.find((kind) => kind.pattern.test(name)) ?? { rank: 4 };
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
  return linkButton(`${name}${suffix}`, asset.browser_download_url);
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

// Discord "Components V2" layout: one container with text blocks, a divider
// and buttons, instead of a classic embed.
const IS_COMPONENTS_V2 = 1 << 15;
const MAX_TEXT_LENGTH = 4000; // Discord's total for all text in one message
const MAX_NOTES_LENGTH = 3000;

function text(content) {
  return { type: 10, content };
}

function separator() {
  return { type: 14, divider: true, spacing: 1 };
}

/**
 * Wraps the container's parts into a Components V2 message. A role ping is
 * placed above the container; all other mentions are blocked.
 */
function v2Message(accentColor, parts, pingRoleId = null) {
  const components = [];
  if (pingRoleId) {
    components.push(text(`<@&${pingRoleId}>`));
  }
  components.push({ type: 17, accent_color: accentColor, components: parts.filter(Boolean) });
  return {
    flags: IS_COMPONENTS_V2,
    components,
    allowedMentions: pingRoleId ? { parse: [], roles: [pingRoleId] } : { parse: [] },
  };
}

/** Escapes characters that would break a [label](url) link. */
function linkLabel(label) {
  return label.replace(/[[\]\\]/g, "\\$&");
}

function relative(isoDate) {
  const time = Date.parse(isoDate ?? "");
  return Number.isNaN(time) ? null : `<t:${Math.floor(time / 1000)}:R>`;
}

function createReleaseMessage(repository, release, { pingRoleId = null, style = null } = {}) {
  const version = release.tag_name || "Untagged release";
  const title = truncate(style?.title
    ? fillTitle(style.title, { repo: repository, version, name: release.name || version }) || `${repository} ${version}`
    : `${repository} ${version}`, 200);
  const rawNotes = release.body?.trim() || "No release notes were provided.";
  const notesStyle = style?.notes ?? "full";
  const notes = notesStyle === "short" ? shortNotes(rawNotes) : rawNotes;
  const published = relative(release.published_at || release.created_at);
  const assets = sortAssets(Array.isArray(release.assets) ? release.assets : []);

  const details = [
    release.prerelease ? "Pre-release" : "New release",
    published ? `published ${published}` : null,
    assets.length > MAX_ASSET_BUTTONS ? `${assets.length} files, first ${MAX_ASSET_BUTTONS} below` : null,
  ].filter(Boolean).join(" · ");

  const heading = release.html_url ? `## [${linkLabel(title)}](${release.html_url})` : `## ${title}`;
  const buttons = [
    linkButton("View on GitHub", release.html_url),
    ...assets.slice(0, MAX_ASSET_BUTTONS).map(assetButton),
  ];

  return v2Message(pickColor(style, release.prerelease ? COLORS.prerelease : COLORS.release), [
    text(`-# ${repository}\n${heading}\n-# ${details}`),
    notesStyle === "hidden" ? null : separator(),
    notesStyle === "hidden" ? null : text(truncate(notes, MAX_NOTES_LENGTH)),
    ...toRows(buttons),
  ], pingRoleId);
}

function createTagMessage(repository, tag, { pingRoleId = null, style = null } = {}) {
  const name = tag.name;
  const encoded = encodeURIComponent(name);
  const treeUrl = `https://github.com/${repository}/tree/${encoded}`;
  const sha = tag.commit?.sha;
  const commit = sha ? ` · commit [\`${sha.slice(0, 7)}\`](https://github.com/${repository}/commit/${sha})` : "";

  return v2Message(pickColor(style, COLORS.tag), [
    text(`-# ${repository}\n## [${linkLabel(truncate(`${repository} ${name}`, 200))}](${treeUrl})\n-# New tag${commit}`),
    ...toRows([
      linkButton("View on GitHub", treeUrl),
      linkButton("Source code (.zip)", `https://github.com/${repository}/archive/refs/tags/${encoded}.zip`),
    ]),
  ], pingRoleId);
}

/**
 * One message summarising new commits (newest first). `previousSha` enables a
 * "Compare changes" link; `incomplete` means more commits arrived than GitHub
 * returned in one page.
 */
function createCommitsMessage(repository, branch, commits, { previousSha = null, incomplete = false, pingRoleId = null, style = null } = {}) {
  const count = commits.length;
  const lines = commits.slice(0, MAX_COMMIT_LINES).map((commit) => {
    const message = (commit.commit?.message ?? "").split("\n")[0] || "(no message)";
    const author = commit.author?.login ?? commit.commit?.author?.name ?? "unknown";
    return `[\`${commit.sha.slice(0, 7)}\`](${commit.html_url}) ${truncate(message, 100)} — ${truncate(author, 40)}`;
  });
  if (count > MAX_COMMIT_LINES) {
    lines.push(`-# …and ${count - MAX_COMMIT_LINES}${incomplete ? "+" : ""} more`);
  }

  const newest = commits[0];
  const branchLabel = branch || "default branch";
  const compareUrl = previousSha && !incomplete
    ? `https://github.com/${repository}/compare/${previousSha}...${newest.sha}`
    : null;
  const title = truncate(`${count}${incomplete ? "+" : ""} new commit${count === 1 ? "" : "s"} on ${branchLabel}`, 200);
  const when = relative(newest.commit?.committer?.date);

  return v2Message(pickColor(style, COLORS.commits), [
    text(`-# ${repository}\n## [${linkLabel(title)}](${compareUrl ?? newest.html_url})${when ? `\n-# Latest ${when}` : ""}`),
    separator(),
    text(truncate(lines.join("\n"), MAX_NOTES_LENGTH)),
    ...toRows([
      compareUrl ? linkButton("Compare changes", compareUrl) : null,
      linkButton("Latest commit", newest.html_url),
    ]),
  ], pingRoleId);
}

/**
 * A successful deployment, such as a website going live. `status` is the
 * deployment's latest status from GitHub.
 */
function commitLine(commit) {
  const message = (commit.commit?.message ?? "").split("\n")[0] || "(no message)";
  const author = commit.author?.login ?? commit.commit?.author?.name ?? "unknown";
  return `[\`${commit.sha.slice(0, 7)}\`](${commit.html_url}) ${truncate(message, 100)} — ${truncate(author, 40)}`;
}

function createDeploymentMessage(repository, deployment, status, { pingRoleId = null, changes = null, style = null } = {}) {
  const environment = deployment.environment || "an environment";
  const siteUrl = status.environment_url || null;
  const logUrl = status.log_url || status.target_url || null;
  const deploymentsUrl = `https://github.com/${repository}/deployments/${encodeURIComponent(deployment.environment || "")}`;
  const title = truncate(`Deployed to ${environment}`, 200);
  const when = relative(status.created_at || deployment.created_at);
  const sha = deployment.sha ? `\`${deployment.sha.slice(0, 7)}\`` : null;
  const ref = deployment.ref && deployment.ref !== deployment.sha ? `\`${truncate(deployment.ref, 60)}\`` : null;
  const details = [
    "New deployment",
    when,
    ref || sha ? `from ${[ref, sha].filter(Boolean).join(" ")}` : null,
    deployment.creator?.login ? `by ${truncate(deployment.creator.login, 40)}` : null,
  ].filter(Boolean).join(" · ");
  const description = (status.description || deployment.description || "").trim();
  let changelog = null;
  if (changes?.commits?.length) {
    const lines = changes.commits.slice(0, MAX_COMMIT_LINES).map(commitLine);
    const more = Math.max(changes.total ?? 0, changes.commits.length) - lines.length;
    if (more > 0) {
      lines.push(`-# …and ${more} more`);
    }
    const total = Math.max(changes.total ?? 0, changes.commits.length);
    changelog = `**${total} change${total === 1 ? "" : "s"}**\n${lines.join("\n")}`;
  }

  return v2Message(pickColor(style, COLORS.deployment), [
    text(`-# ${repository}\n## [${linkLabel(title)}](${siteUrl ?? logUrl ?? deploymentsUrl})\n-# ${details}`),
    description || changelog ? separator() : null,
    description ? text(truncate(description, 1000)) : null,
    changelog ? text(truncate(changelog, MAX_NOTES_LENGTH)) : null,
    ...toRows([
      siteUrl ? linkButton("Visit site", siteUrl) : null,
      changes?.compareUrl ? linkButton("Changes", changes.compareUrl) : null,
      linkButton("View deployment", logUrl ?? deploymentsUrl),
    ]),
  ], pingRoleId);
}

function labelList(labels) {
  const names = (labels ?? []).map((label) => (typeof label === "string" ? label : label?.name)).filter(Boolean);
  return names.length ? names.slice(0, 5).map((name) => `\`${truncate(name, 40)}\``).join(" ") : null;
}

function createIssueMessage(repository, issue, { pingRoleId = null, style = null } = {}) {
  const title = truncate(`#${issue.number} ${issue.title || "Untitled issue"}`, 200);
  const details = [
    "New issue",
    relative(issue.created_at),
    issue.user?.login ? `by ${truncate(issue.user.login, 40)}` : null,
    labelList(issue.labels),
  ].filter(Boolean).join(" · ");
  const body = issue.body?.trim();
  return v2Message(pickColor(style, COLORS.issue), [
    text(`-# ${repository}\n## [${linkLabel(title)}](${issue.html_url})\n-# ${details}`),
    body && style?.notes !== "hidden" ? separator() : null,
    body && style?.notes !== "hidden" ? text(truncate(style?.notes === "short" ? shortNotes(body) : body, 1500)) : null,
    ...toRows([linkButton("View issue", issue.html_url)]),
  ], pingRoleId);
}

function createPullMessage(repository, pull, { pingRoleId = null, style = null } = {}) {
  const title = truncate(`#${pull.number} ${pull.title || "Untitled pull request"}`, 200);
  const details = [
    "Merged pull request",
    relative(pull.merged_at),
    pull.user?.login ? `by ${truncate(pull.user.login, 40)}` : null,
    pull.base?.ref ? `into \`${truncate(pull.base.ref, 60)}\`` : null,
    labelList(pull.labels),
  ].filter(Boolean).join(" · ");
  const body = pull.body?.trim();
  return v2Message(pickColor(style, COLORS.pull), [
    text(`-# ${repository}\n## [${linkLabel(title)}](${pull.html_url})\n-# ${details}`),
    body && style?.notes !== "hidden" ? separator() : null,
    body && style?.notes !== "hidden" ? text(truncate(style?.notes === "short" ? shortNotes(body) : body, 1500)) : null,
    ...toRows([linkButton("View pull request", pull.html_url), linkButton("Files changed", `${pull.html_url}/files`)]),
  ], pingRoleId);
}

function createStarMessage(repository, milestone, stars) {
  const url = `https://github.com/${repository}`;
  return v2Message(COLORS.stars, [
    text(`-# ${repository}\n## [${linkLabel(`${repository} reached ${milestone.toLocaleString("en-US")} stars`)}](${url}/stargazers)\n-# Now at ${stars.toLocaleString("en-US")} stars`),
    ...toRows([linkButton("View on GitHub", url)]),
  ]);
}

/** A daily or weekly summary of queued items (lines already formatted). */
function createDigestMessage(repository, watch, lines, { period = "daily", pingRoleId = null, style = null } = {}) {
  const shown = lines.slice(0, 25);
  const more = lines.length - shown.length;
  const label = { commits: "commits", tags: "tags", issues: "new issues", pulls: "merged pull requests", releases: "releases", deployments: "deployments" }[watch] ?? watch;
  return v2Message(pickColor(style, COLORS.digest), [
    text(`-# ${repository}\n## ${period === "weekly" ? "Weekly" : "Daily"} digest: ${lines.length} ${label}`),
    separator(),
    text(truncate(shown.join("\n") + (more > 0 ? `\n-# …and ${more} more` : ""), MAX_NOTES_LENGTH)),
    ...toRows([linkButton("View on GitHub", `https://github.com/${repository}`)]),
  ], pingRoleId);
}

/** All text in a Components V2 message, for tests and length checks. */
function messageText(message) {
  const parts = [];
  const walk = (components) => {
    for (const component of components ?? []) {
      if (component.type === 10) {
        parts.push(component.content);
      }
      walk(component.components);
    }
  };
  walk(message.components);
  return parts.join("\n");
}

module.exports = {
  IS_COMPONENTS_V2,
  MAX_TEXT_LENGTH,
  linkButton,
  messageText,
  separator,
  text,
  v2Message,
  createReleaseMessage,
  createTagMessage,
  createCommitsMessage,
  createDeploymentMessage,
  createIssueMessage,
  createPullMessage,
  createStarMessage,
  createDigestMessage,
  commitLine,
};

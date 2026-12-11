const MAX_DESCRIPTION_LENGTH = 4096;

function truncate(text, maximum) {
  if (text.length <= maximum) {
    return text;
  }
  return `${text.slice(0, maximum - 1)}…`;
}

function createReleaseEmbed(repository, release) {
  const notes = release.body?.trim() || "No release notes were provided.";
  const version = release.tag_name || "Untagged release";
  const publishedAt = release.published_at || release.created_at;

  return {
    color: 0x2da44e,
    title: truncate(`${repository} ${version}`, 256),
    url: release.html_url,
    description: truncate(notes, MAX_DESCRIPTION_LENGTH),
    fields: [
      { name: "Repository", value: repository, inline: true },
      { name: "Version", value: truncate(version, 1024), inline: true },
      {
        name: "Published",
        value: publishedAt ? `<t:${Math.floor(Date.parse(publishedAt) / 1000)}:F>` : "Unknown",
        inline: true,
      },
    ],
    footer: { text: "GitHub Releases" },
  };
}

module.exports = { createReleaseEmbed };

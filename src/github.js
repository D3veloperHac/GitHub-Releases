const API_ROOT = "https://api.github.com";
const PAGE_SIZE = 100;

function createGitHubClient(token) {
  async function request(repository, url, { notFoundMessage } = {}) {
    const headers = {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "GitHub-Releases-Discord-Bot",
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const response = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) {
      if (response.status === 404) {
        throw new Error(notFoundMessage ?? `Repository ${repository} was not found or is not accessible.`);
      }
      if (response.status === 403 || response.status === 429) {
        throw new Error(`GitHub API rate limit or permission error (${response.status}).`);
      }
      throw new Error(`GitHub API returned HTTP ${response.status} for ${repository}.`);
    }

    return response.json();
  }

  async function getReleasePage(repository, page, perPage = PAGE_SIZE) {
    const url = new URL(`${API_ROOT}/repos/${repository}/releases`);
    url.searchParams.set("per_page", String(perPage));
    url.searchParams.set("page", String(page));
    const releases = await request(repository, url);
    if (!Array.isArray(releases)) {
      throw new Error(`GitHub returned an unexpected releases response for ${repository}.`);
    }
    return releases;
  }

  return {
    async getLatestRelease(repository) {
      const releases = await getReleasePage(repository, 1, 1);
      return releases[0] ?? null;
    },

    async getReleaseByTag(repository, tag) {
      const url = new URL(`${API_ROOT}/repos/${repository}/releases/tags/${encodeURIComponent(tag)}`);
      return request(repository, url, {
        notFoundMessage: `No release tagged \`${tag}\` was found in ${repository} (or the repository isn't accessible).`,
      });
    },

    async getNewReleases(repository, lastReleaseId) {
      const found = [];
      let page = 1;
      let checkpointFound = lastReleaseId === null;

      while (true) {
        const releases = await getReleasePage(repository, page);
        for (const release of releases) {
          if (release.id === lastReleaseId) {
            checkpointFound = true;
            break;
          }
          if (lastReleaseId === null || release.id > lastReleaseId) {
            found.push(release);
          }
        }

        if (checkpointFound || releases.length < PAGE_SIZE) {
          break;
        }
        page += 1;
      }

      return found.reverse();
    },
  };
}

module.exports = { createGitHubClient };

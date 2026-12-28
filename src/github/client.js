const API_ROOT = "https://api.github.com";
const PAGE_SIZE = 100;

/** Explains a 403/429 from GitHub: a rate limit (and when it resets) or missing access. */
async function describeForbidden(response, hasToken) {
  const headers = response.headers;
  const remaining = headers?.get?.("x-ratelimit-remaining");
  const reset = Number(headers?.get?.("x-ratelimit-reset"));
  const retryAfter = Number(headers?.get?.("retry-after"));
  let message = "";
  try {
    message = String((await response.json())?.message ?? "");
  } catch {
    // No JSON body.
  }

  const rateLimited = remaining === "0" || response.status === 429 || /rate limit/i.test(message);
  if (rateLimited) {
    let when = "";
    if (Number.isFinite(retryAfter) && retryAfter > 0) {
      when = ` Try again in ${Math.ceil(retryAfter / 60)} min.`;
    } else if (Number.isFinite(reset) && reset > 0) {
      when = ` It resets at ${new Date(reset * 1000).toISOString().slice(11, 16)} UTC.`;
    }
    const advice = hasToken
      ? ""
      : " No GITHUB_TOKEN is set, so the limit is 60 requests an hour, shared with everything on this server's IP address. Set GITHUB_TOKEN to raise it to 5,000.";
    return `GitHub API rate limit reached (${response.status}).${when}${advice}`;
  }
  // GitHub's own message is specific (for example an organization's token
  // policy), so only add the generic hint when it doesn't say much.
  const generic = !message || /not accessible|not found|forbidden$/i.test(message);
  const hint = generic ? " If this is a private repository, the GITHUB_TOKEN needs access to it." : "";
  return `GitHub refused access (${response.status})${message ? `: ${message.replace(/\.?$/, ".")}` : "."}${hint}`;
}

/**
 * `token` is a GitHub token, or a function returning one (used for GitHub
 * App installation tokens, which expire every hour).
 */
function createGitHubClient(token) {
  const warnedOrganizations = new Set();
  // GitHub's rate limit as of the latest authenticated response.
  const rate = { limit: null, remaining: null, resetAt: null, updatedAt: null };
  const getToken = typeof token === "function" ? token : async () => token;

  async function send(url, useToken) {
    const headers = {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "GitHub-Releases-Discord-Bot",
    };
    if (useToken) {
      headers.Authorization = `Bearer ${await getToken()}`;
    }
    const started = Date.now();
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
    const remainingHeader = response.headers?.get?.("x-ratelimit-remaining");
    if (useToken && remainingHeader !== null && remainingHeader !== undefined) {
      rate.limit = Number(response.headers.get("x-ratelimit-limit")) || null;
      rate.remaining = Number(remainingHeader);
      rate.resetAt = (Number(response.headers.get("x-ratelimit-reset")) || 0) * 1000 || null;
      rate.updatedAt = Date.now();
    }
    console.trace?.(`GitHub GET ${url.pathname ?? url}${url.search ?? ""} → ${response.status} in ${Date.now() - started} ms`
      + ` (rate limit left: ${response.headers?.get?.("x-ratelimit-remaining") ?? "?"}${useToken ? "" : ", no token"})`);
    return response;
  }

  /**
   * True when GitHub refused the token because of an organization's rules
   * (token lifetime, SAML single sign-on, token type), not a rate limit.
   */
  async function refusedByOrganizationPolicy(response) {
    if (response.status !== 403 || response.headers?.get?.("x-ratelimit-remaining") === "0") {
      return false;
    }
    try {
      const body = await response.clone().json();
      return /organization|SAML|single sign-on/i.test(String(body?.message ?? ""));
    } catch {
      return false;
    }
  }

  async function request(repository, url, { notFoundMessage } = {}) {
    let response = await send(url, Boolean(token));
    if (token && await refusedByOrganizationPolicy(response)) {
      // Public repositories don't need the token, so try again without it.
      const fallback = await send(url, false);
      if (fallback.ok) {
        const organization = repository.split("/")[0].toLowerCase();
        if (!warnedOrganizations.has(organization)) {
          warnedOrganizations.add(organization);
          console.warn(
            `GitHub refused the GITHUB_TOKEN for ${repository} because of the ${repository.split("/")[0]} organization's rules,`
            + ` so its public repositories are checked without the token (60 requests an hour).`
            + ` Fix the token to remove this limit: ${await response.clone().json().then((body) => body.message).catch(() => "")}`,
          );
        }
        response = fallback;
      }
    }

    if (!response.ok) {
      if (response.status === 404) {
        throw new Error(notFoundMessage ?? `Repository ${repository} was not found or is not accessible.`);
      }
      if (response.status === 401) {
        throw new Error(typeof token === "function"
          ? "GitHub rejected this server's GitHub connection (401). Reconnect it with /github connect."
          : "GitHub rejected the GITHUB_TOKEN (401). It may be wrong or expired; create a new one.");
      }
      if (response.status === 403 || response.status === 429) {
        throw new Error(await describeForbidden(response, Boolean(token)));
      }
      if (response.status === 409) {
        throw new Error(`${repository} is empty (it has no commits yet).`);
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
    /** GitHub's rate limit from the latest response: { limit, remaining, resetAt, updatedAt }. */
    rateLimit: () => ({ ...rate }),

    /**
     * Newest release on the repository's releases list. With
     * includePrereleases: false, pre-releases and drafts are skipped.
     */
    async getLatestRelease(repository, { includePrereleases = true } = {}) {
      if (includePrereleases) {
        const releases = await getReleasePage(repository, 1, 1);
        return releases[0] ?? null;
      }
      const releases = await getReleasePage(repository, 1, 30);
      return releases.find((release) => !release.prerelease && !release.draft) ?? null;
    },

    /** Recent deployments, newest first, optionally for one environment (for example "production"). */
    async getDeployments(repository, environment = null) {
      const url = new URL(`${API_ROOT}/repos/${repository}/deployments`);
      url.searchParams.set("per_page", "30");
      if (environment) {
        url.searchParams.set("environment", environment);
      }
      const deployments = await request(repository, url);
      if (!Array.isArray(deployments)) {
        throw new Error(`GitHub returned an unexpected deployments response for ${repository}.`);
      }
      return deployments;
    },

    /** A deployment's status updates, newest first. */
    async getDeploymentStatuses(repository, deploymentId) {
      const url = new URL(`${API_ROOT}/repos/${repository}/deployments/${encodeURIComponent(deploymentId)}/statuses`);
      url.searchParams.set("per_page", "10");
      const statuses = await request(repository, url);
      if (!Array.isArray(statuses)) {
        throw new Error(`GitHub returned an unexpected deployment status response for ${repository}.`);
      }
      return statuses;
    },

    /** Basic repository details; `private` says whether it's private. */
    async getRepository(repository) {
      const info = await request(repository, new URL(`${API_ROOT}/repos/${repository}`));
      if (typeof info !== "object" || info === null || typeof info.private !== "boolean") {
        throw new Error(`GitHub returned an unexpected repository response for ${repository}.`);
      }
      return info;
    },

    /** Commits between two commits (oldest first, up to 250), for a deployment's changelog. */
    async compareCommits(repository, base, head) {
      const url = new URL(`${API_ROOT}/repos/${repository}/compare/${encodeURIComponent(base)}...${encodeURIComponent(head)}`);
      url.searchParams.set("per_page", "100");
      const comparison = await request(repository, url);
      if (!Array.isArray(comparison?.commits)) {
        throw new Error(`GitHub returned an unexpected compare response for ${repository}.`);
      }
      return comparison;
    },

    /** Up to 100 tags, as GitHub lists them (newest-looking names first). */
    async getTags(repository) {
      const url = new URL(`${API_ROOT}/repos/${repository}/tags`);
      url.searchParams.set("per_page", String(PAGE_SIZE));
      const tags = await request(repository, url);
      if (!Array.isArray(tags)) {
        throw new Error(`GitHub returned an unexpected tags response for ${repository}.`);
      }
      return tags;
    },

    /** Up to 100 recent commits on a branch (the default branch when branch is empty), newest first. */
    async getCommits(repository, branch = null) {
      const url = new URL(`${API_ROOT}/repos/${repository}/commits`);
      url.searchParams.set("per_page", String(PAGE_SIZE));
      if (branch) {
        url.searchParams.set("sha", branch);
      }
      const commits = await request(repository, url, {
        notFoundMessage: branch
          ? `Branch \`${branch}\` was not found in ${repository} (or the repository isn't accessible).`
          : undefined,
      });
      if (!Array.isArray(commits)) {
        throw new Error(`GitHub returned an unexpected commits response for ${repository}.`);
      }
      return commits;
    },

    /** The newest releases (first page), for noticing edited notes or files. */
    async getRecentReleases(repository, count = 10) {
      return getReleasePage(repository, 1, count);
    },

    /** Recently opened issues (not pull requests), newest first. */
    async getIssues(repository) {
      const url = new URL(`${API_ROOT}/repos/${repository}/issues`);
      url.searchParams.set("state", "all");
      url.searchParams.set("sort", "created");
      url.searchParams.set("direction", "desc");
      url.searchParams.set("per_page", "30");
      const issues = await request(repository, url);
      if (!Array.isArray(issues)) {
        throw new Error(`GitHub returned an unexpected issues response for ${repository}.`);
      }
      return issues.filter((issue) => !issue.pull_request);
    },

    /** Recently merged pull requests, most recently updated first. */
    async getMergedPulls(repository) {
      const url = new URL(`${API_ROOT}/repos/${repository}/pulls`);
      url.searchParams.set("state", "closed");
      url.searchParams.set("sort", "updated");
      url.searchParams.set("direction", "desc");
      url.searchParams.set("per_page", "30");
      const pulls = await request(repository, url);
      if (!Array.isArray(pulls)) {
        throw new Error(`GitHub returned an unexpected pull requests response for ${repository}.`);
      }
      return pulls.filter((pull) => pull.merged_at);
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

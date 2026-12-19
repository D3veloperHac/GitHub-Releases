const crypto = require("node:crypto");
const { createGitHubClient } = require("./github");

const API_ROOT = "https://api.github.com";
const STATE_TTL_MS = 15 * 60 * 1000;
const HEADERS = {
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
  "User-Agent": "GitHub-Releases-Discord-Bot",
};

function base64url(input) {
  return Buffer.from(input).toString("base64url");
}

/** A short-lived JWT that authenticates as the GitHub App itself. */
function createAppJwt(appId, privateKey, now = Date.now()) {
  const seconds = Math.floor(now / 1000);
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64url(JSON.stringify({ iat: seconds - 60, exp: seconds + 9 * 60, iss: String(appId) }));
  const signature = crypto.sign("RSA-SHA256", Buffer.from(`${header}.${payload}`), privateKey).toString("base64url");
  return `${header}.${payload}.${signature}`;
}

/**
 * Signed "state" for the connect link: which server and Discord user started
 * it, and until when it's valid. Stops someone from attaching their GitHub
 * to a server they didn't start the connection from.
 */
function signState(secret, { guildId, userId, fromDashboard = false }, now = Date.now()) {
  const fields = { g: guildId, u: userId, e: now + STATE_TTL_MS, n: crypto.randomBytes(8).toString("hex") };
  if (fromDashboard) {
    // Started from the web dashboard, so the GitHub page links back to it.
    fields.d = 1;
  }
  const body = base64url(JSON.stringify(fields));
  const mac = crypto.createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${mac}`;
}

function verifyState(secret, state, now = Date.now()) {
  const [body, mac] = String(state ?? "").split(".");
  if (!body || !mac) {
    return null;
  }
  const expected = crypto.createHmac("sha256", secret).update(body).digest("base64url");
  const given = Buffer.from(mac);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, Buffer.from(expected))) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (typeof parsed.e !== "number" || parsed.e < now || !/^\d{15,22}$/.test(parsed.g) || !/^\d{15,22}$/.test(parsed.u)) {
      return null;
    }
    return { guildId: parsed.g, userId: parsed.u, fromDashboard: parsed.d === 1 };
  } catch {
    return null;
  }
}

/**
 * Per-server GitHub connections through a GitHub App. Returns null when the
 * app isn't configured.
 */
function createGitHubApp({ appId, slug, privateKey, clientId, clientSecret, publicUrl, fetchImpl = fetch }) {
  if (!appId || !slug || !privateKey || !clientId || !clientSecret || !publicUrl) {
    return null;
  }
  const tokens = new Map(); // installation ID → { token, expiresAt }
  const clients = new Map(); // installation ID → GitHub client

  async function appRequest(path, options = {}) {
    const response = await fetchImpl(`${API_ROOT}${path}`, {
      ...options,
      headers: { ...HEADERS, Authorization: `Bearer ${createAppJwt(appId, privateKey)}`, ...options.headers },
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) {
      throw new Error(`GitHub App request failed (${response.status}).`);
    }
    return response.json();
  }

  async function installationToken(installationId) {
    const cached = tokens.get(installationId);
    if (cached && cached.expiresAt - Date.now() > 5 * 60 * 1000) {
      return cached.token;
    }
    const body = await appRequest(`/app/installations/${encodeURIComponent(installationId)}/access_tokens`, { method: "POST" });
    tokens.set(installationId, { token: body.token, expiresAt: Date.parse(body.expires_at) || Date.now() + 55 * 60 * 1000 });
    return body.token;
  }

  return {
    callbackPath: "/github/setup",
    installUrl(guildId, userId, { fromDashboard = false } = {}) {
      const url = new URL(`https://github.com/apps/${slug}/installations/new`);
      url.searchParams.set("state", signState(clientSecret, { guildId, userId, fromDashboard }));
      return url.toString();
    },
    verifyState: (state) => verifyState(clientSecret, state),
    /** A GitHub client that acts as the installation (sees only what it was given). */
    clientFor(installationId) {
      const id = Number(installationId);
      if (!clients.has(id)) {
        clients.set(id, createGitHubClient(() => installationToken(id)));
      }
      return clients.get(id);
    },
    forget(installationId) {
      tokens.delete(Number(installationId));
      clients.delete(Number(installationId));
    },
    async getInstallation(installationId) {
      return appRequest(`/app/installations/${encodeURIComponent(installationId)}`);
    },
    /**
     * Swaps the OAuth code GitHub sends after installing for the GitHub user,
     * and checks that this user can access the installation. Without this,
     * anyone could connect someone else's installation by changing its ID.
     */
    async verifyInstaller(code, installationId) {
      const tokenResponse = await fetchImpl("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json", "User-Agent": HEADERS["User-Agent"] },
        body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code }),
        signal: AbortSignal.timeout(15000),
      });
      const tokenBody = await tokenResponse.json().catch(() => ({}));
      if (!tokenResponse.ok || !tokenBody.access_token) {
        throw new Error("GitHub didn't accept the sign-in. Try connecting again.");
      }
      const userToken = tokenBody.access_token;
      try {
        for (let page = 1; page <= 10; page += 1) {
          const response = await fetchImpl(`${API_ROOT}/user/installations?per_page=100&page=${page}`, {
            headers: { ...HEADERS, Authorization: `Bearer ${userToken}` },
            signal: AbortSignal.timeout(15000),
          });
          if (!response.ok) {
            throw new Error("Couldn't check your GitHub installations.");
          }
          const body = await response.json();
          const installations = Array.isArray(body.installations) ? body.installations : [];
          const found = installations.find((installation) => String(installation.id) === String(installationId));
          if (found) {
            return { account: found.account?.login ?? null };
          }
          if (installations.length < 100) {
            break;
          }
        }
      } finally {
        // The user token was only needed for this check.
        void fetchImpl(`${API_ROOT}/applications/${clientId}/token`, {
          method: "DELETE",
          headers: {
            ...HEADERS,
            Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ access_token: userToken }),
        }).catch(() => {});
      }
      throw new Error("Your GitHub account can't access that installation.");
    },
  };
}

module.exports = { createGitHubApp, createAppJwt, signState, verifyState };

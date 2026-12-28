// Sign in with Discord (OAuth2 authorization code grant) for the dashboard.
// Only the "identify" and "guilds" scopes are asked for: who someone is and
// which servers they're in. Nothing is ever done on their behalf.
const API = "https://discord.com/api/v10";
const AUTHORIZE_URL = "https://discord.com/oauth2/authorize";
const SCOPES = "identify guilds";

class OAuthError extends Error {
  constructor(message, { status = 0, retryAfter = 0 } = {}) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

function createDiscordOAuth({ clientId, clientSecret, redirectUri, fetchImpl = fetch }) {
  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");

  async function call(path, { method = "GET", token = null, form = null } = {}) {
    const headers = { Accept: "application/json", "User-Agent": "GitHubReleasesBot (dashboard)" };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (form) {
      headers.Authorization = `Basic ${basic}`;
      headers["Content-Type"] = "application/x-www-form-urlencoded";
    }
    let response;
    try {
      response = await fetchImpl(`${API}${path}`, {
        method,
        headers,
        body: form ? new URLSearchParams(form).toString() : undefined,
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new OAuthError("Couldn't reach Discord. Try again in a moment.");
    }
    if (response.status === 429) {
      const retryAfter = Number(response.headers.get?.("retry-after")) || 5;
      throw new OAuthError("Discord is rate limiting sign-ins. Try again in a few seconds.", { status: 429, retryAfter });
    }
    if (!response.ok) {
      throw new OAuthError(response.status === 401 ? "Your Discord sign-in expired." : `Discord returned HTTP ${response.status}.`, { status: response.status });
    }
    return response.status === 204 ? null : response.json().catch(() => null);
  }

  return {
    redirectUri,
    /** Where to send someone to sign in. `consent` shows Discord's screen even if they agreed before. */
    authorizeUrl(state, { consent = false } = {}) {
      const url = new URL(AUTHORIZE_URL);
      url.searchParams.set("response_type", "code");
      url.searchParams.set("client_id", clientId);
      url.searchParams.set("scope", SCOPES);
      url.searchParams.set("state", state);
      url.searchParams.set("redirect_uri", redirectUri);
      url.searchParams.set("prompt", consent ? "consent" : "none");
      return url.toString();
    },
    /** Swaps the code from the callback for an access token. */
    async exchange(code) {
      const body = await call("/oauth2/token", {
        method: "POST",
        form: { grant_type: "authorization_code", code, redirect_uri: redirectUri },
      });
      if (!body?.access_token) {
        throw new OAuthError("Discord didn't accept the sign-in. Try again.");
      }
      const scopes = String(body.scope ?? "").split(" ");
      if (!scopes.includes("identify") || !scopes.includes("guilds")) {
        throw new OAuthError("Allow access to your username and server list to use the dashboard.");
      }
      return {
        accessToken: body.access_token,
        refreshToken: typeof body.refresh_token === "string" ? body.refresh_token : null,
        expiresAt: Date.now() + (Number(body.expires_in) || 604800) * 1000,
      };
    },
    /** Gets a new access token so a sign-in can outlast the first one. */
    async refresh(refreshToken) {
      const body = await call("/oauth2/token", {
        method: "POST",
        form: { grant_type: "refresh_token", refresh_token: refreshToken },
      });
      if (!body?.access_token) {
        throw new OAuthError("Your Discord sign-in expired.");
      }
      return {
        accessToken: body.access_token,
        refreshToken: typeof body.refresh_token === "string" ? body.refresh_token : refreshToken,
        expiresAt: Date.now() + (Number(body.expires_in) || 604800) * 1000,
      };
    },
    async user(token) {
      const body = await call("/users/@me", { token });
      if (!/^\d{15,22}$/.test(String(body?.id ?? ""))) {
        throw new OAuthError("Discord returned an unexpected account.");
      }
      return {
        id: body.id,
        username: String(body.username ?? ""),
        globalName: body.global_name ? String(body.global_name) : null,
        avatar: /^(a_)?[a-f0-9]{32}$/.test(body.avatar ?? "") ? body.avatar : null,
      };
    },
    /** The servers someone is in, with their permissions there. */
    async guilds(token) {
      const all = [];
      let after = null;
      for (let page = 0; page < 5; page += 1) {
        const query = new URLSearchParams({ limit: "200" });
        if (after) query.set("after", after);
        const body = await call(`/users/@me/guilds?${query}`, { token });
        const list = Array.isArray(body) ? body : [];
        for (const guild of list) {
          if (!/^\d{15,22}$/.test(String(guild?.id ?? ""))) continue;
          all.push({
            id: guild.id,
            name: String(guild.name ?? ""),
            icon: /^(a_)?[a-f0-9]{32}$/.test(guild.icon ?? "") ? guild.icon : null,
            owner: guild.owner === true,
            permissions: /^\d+$/.test(String(guild.permissions ?? "")) ? BigInt(guild.permissions) : 0n,
          });
        }
        if (list.length < 200) break;
        after = list.at(-1).id;
      }
      return all;
    },
    /** Ends the sign-in on Discord's side too. Failures are ignored. */
    async revoke(token) {
      await call("/oauth2/token/revoke", { method: "POST", form: { token, token_type_hint: "access_token" } }).catch(() => {});
    },
  };
}

module.exports = { createDiscordOAuth, OAuthError, SCOPES };

import type { AuthRequest, OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { Hono } from "hono";
import type { WorkerEnv, GmailProps } from "./types";
import {
  GMAIL_SCOPES,
  buildGoogleAuthorizeUrl,
  exchangeGoogleAuthCode,
  fetchGoogleUserInfo,
  randomToken,
  redirectUriFor,
} from "./utils";

type HandlerEnv = WorkerEnv & { OAUTH_PROVIDER: OAuthHelpers };
type HandlerBindings = { Bindings: HandlerEnv };

const STATE_TTL_SECONDS = 60 * 10;

function stateKey(token: string): string {
  return `oauth:state:${token}`;
}

const app = new Hono<HandlerBindings>();

// Home page — friendly landing if someone hits the Worker root.
app.get("/", (c) => {
  return c.html(
    `<!doctype html><meta charset=utf-8><title>Gmail MCP</title>
     <style>body{font-family:system-ui;max-width:640px;margin:3rem auto;padding:0 1rem;line-height:1.5}</style>
     <h1>Gmail MCP</h1>
     <p>This is an MCP server. Add it to Claude Code with the bundled plugin, or point your MCP client at <code>${new URL("/mcp", c.req.url).href}</code>.</p>`,
  );
});

// Start of the OAuth dance. The MCP client hits /authorize with a standard
// OAuth 2.1 request; we stash that request, redirect the user to Google,
// and let Google redirect back to /callback.
app.get("/authorize", async (c) => {
  const oauthReqInfo = await c.env.OAUTH_PROVIDER.parseAuthRequest(c.req.raw);
  if (!oauthReqInfo.clientId) return c.text("Invalid request", 400);

  const stateToken = randomToken(24);
  await c.env.OAUTH_KV.put(stateKey(stateToken), JSON.stringify(oauthReqInfo), {
    expirationTtl: STATE_TTL_SECONDS,
  });

  const url = buildGoogleAuthorizeUrl({
    clientId: c.env.GOOGLE_CLIENT_ID,
    redirectUri: redirectUriFor(c.req.raw),
    state: stateToken,
    scope: GMAIL_SCOPES,
  });
  return c.redirect(url);
});

app.get("/callback", async (c) => {
  const code = c.req.query("code");
  const state = c.req.query("state");
  const error = c.req.query("error");

  if (error) return c.text(`Google returned error: ${error}`, 400);
  if (!code || !state) return c.text("Missing code or state", 400);

  const stored = await c.env.OAUTH_KV.get(stateKey(state));
  if (!stored) return c.text("Invalid or expired state", 400);
  await c.env.OAUTH_KV.delete(stateKey(state));

  const oauthReqInfo = JSON.parse(stored) as AuthRequest;
  if (!oauthReqInfo.clientId) return c.text("Invalid OAuth state", 400);

  const tokens = await exchangeGoogleAuthCode({
    code,
    clientId: c.env.GOOGLE_CLIENT_ID,
    clientSecret: c.env.GOOGLE_CLIENT_SECRET,
    redirectUri: redirectUriFor(c.req.raw),
  });

  if (!tokens.refresh_token) {
    return c.text(
      "Google did not return a refresh_token. Revoke the app at https://myaccount.google.com/permissions and try again.",
      400,
    );
  }

  const user = await fetchGoogleUserInfo(tokens.access_token);
  const expiresAt = Date.now() + tokens.expires_in * 1000;

  const props: GmailProps = {
    sub: user.sub,
    email: user.email,
    name: user.name,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    accessTokenExpiresAt: expiresAt,
  };

  const { redirectTo } = await c.env.OAUTH_PROVIDER.completeAuthorization({
    request: oauthReqInfo,
    userId: user.sub,
    scope: oauthReqInfo.scope,
    metadata: { label: user.email },
    props: props as unknown as Record<string, unknown>,
  });

  return c.redirect(redirectTo);
});

export { app as GoogleHandler };

// Context threaded through OAuthProvider into the McpAgent as `this.props`.
// Encrypted and stored alongside the issued MCP access token.
export interface GmailProps extends Record<string, unknown> {
  email: string;
  name?: string;
  sub: string;
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresAt: number;
}

export interface WorkerEnv {
  OAUTH_KV: KVNamespace;
  MCP_OBJECT: DurableObjectNamespace;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  COOKIE_ENCRYPTION_KEY: string;
}

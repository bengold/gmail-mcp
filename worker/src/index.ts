import OAuthProvider from "@cloudflare/workers-oauth-provider";

import { GmailMCP } from "./mcp";
import { GoogleHandler } from "./google-handler";

export { GmailMCP };

export default new OAuthProvider({
  apiHandler: GmailMCP.serve("/mcp") as unknown as ExportedHandler,
  apiRoute: "/mcp",
  authorizeEndpoint: "/authorize",
  tokenEndpoint: "/token",
  clientRegistrationEndpoint: "/register",
  defaultHandler: GoogleHandler as unknown as ExportedHandler,
});

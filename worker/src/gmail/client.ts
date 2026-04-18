import { refreshGoogleAccessToken } from "../utils";
import type { GmailProps, WorkerEnv } from "../types";

const GMAIL_BASE = "https://gmail.googleapis.com/gmail/v1";
const GMAIL_UPLOAD_BASE = "https://gmail.googleapis.com/upload/gmail/v1";

export class GmailApiError extends Error {
  constructor(public status: number, public body: string, message?: string) {
    super(message ?? `Gmail API ${status}: ${body}`);
  }
}

/**
 * Wraps Google's Gmail API. Transparently refreshes the access token when
 * it's about to expire or after a 401. The refreshed token is cached on the
 * McpAgent's Durable Object via `cacheToken` so subsequent calls reuse it.
 */
export class GmailClient {
  private accessToken: string;
  private expiresAt: number;

  constructor(
    private props: GmailProps,
    private env: WorkerEnv,
    private cacheToken: (token: string, expiresAt: number) => void,
  ) {
    this.accessToken = props.accessToken;
    this.expiresAt = props.accessTokenExpiresAt;
  }

  private async ensureFreshToken(): Promise<void> {
    // Refresh 60s before expiry to avoid racing.
    if (Date.now() < this.expiresAt - 60_000) return;
    const refreshed = await refreshGoogleAccessToken({
      refreshToken: this.props.refreshToken,
      clientId: this.env.GOOGLE_CLIENT_ID,
      clientSecret: this.env.GOOGLE_CLIENT_SECRET,
    });
    this.accessToken = refreshed.access_token;
    this.expiresAt = Date.now() + refreshed.expires_in * 1000;
    this.cacheToken(this.accessToken, this.expiresAt);
  }

  async request<T = unknown>(
    path: string,
    init: RequestInit & { query?: Record<string, string | number | string[] | undefined> } = {},
  ): Promise<T> {
    await this.ensureFreshToken();
    const url = this.buildUrl(GMAIL_BASE + path, init.query);
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${this.accessToken}`);
    if (init.body && !headers.has("content-type")) {
      headers.set("content-type", "application/json");
    }
    const resp = await fetch(url, { ...init, headers });
    if (resp.status === 401) {
      // Force-refresh and retry once.
      this.expiresAt = 0;
      await this.ensureFreshToken();
      headers.set("authorization", `Bearer ${this.accessToken}`);
      const retry = await fetch(url, { ...init, headers });
      return this.parse<T>(retry);
    }
    return this.parse<T>(resp);
  }

  async upload<T = unknown>(
    path: string,
    body: Uint8Array,
    contentType: string,
    query?: Record<string, string>,
  ): Promise<T> {
    await this.ensureFreshToken();
    const url = this.buildUrl(GMAIL_UPLOAD_BASE + path, query);
    const resp = await fetch(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.accessToken}`,
        "content-type": contentType,
      },
      // Cloudflare Workers fetch accepts BufferSource for body.
      body: body as BodyInit,
    });
    return this.parse<T>(resp);
  }

  private buildUrl(base: string, query?: Record<string, string | number | string[] | undefined>): string {
    const url = new URL(base);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v === undefined) continue;
        if (Array.isArray(v)) v.forEach((entry) => url.searchParams.append(k, String(entry)));
        else url.searchParams.set(k, String(v));
      }
    }
    return url.toString();
  }

  private async parse<T>(resp: Response): Promise<T> {
    if (!resp.ok) {
      const text = await resp.text();
      throw new GmailApiError(resp.status, text);
    }
    if (resp.status === 204) return undefined as unknown as T;
    const text = await resp.text();
    if (!text) return undefined as unknown as T;
    return JSON.parse(text) as T;
  }
}

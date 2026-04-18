import type { GmailClient } from "./client";
import { buildRawMessage, type OutgoingMessage } from "./mime";
import type { FullMessage } from "./messages";

export interface Draft {
  id: string;
  message: FullMessage;
}

export async function listDrafts(
  client: GmailClient,
  params: { maxResults?: number; pageToken?: string; q?: string } = {},
): Promise<{ drafts: Draft[]; nextPageToken?: string; resultSizeEstimate?: number }> {
  const r = await client.request<{ drafts?: Draft[]; nextPageToken?: string; resultSizeEstimate?: number }>(
    "/users/me/drafts",
    {
      method: "GET",
      query: { maxResults: params.maxResults ?? 25, pageToken: params.pageToken, q: params.q },
    },
  );
  return { drafts: r.drafts ?? [], nextPageToken: r.nextPageToken, resultSizeEstimate: r.resultSizeEstimate };
}

export async function getDraft(client: GmailClient, id: string, format: "full" | "metadata" | "minimal" | "raw" = "full"): Promise<Draft> {
  return client.request(`/users/me/drafts/${encodeURIComponent(id)}`, { method: "GET", query: { format } });
}

export async function createDraft(client: GmailClient, msg: OutgoingMessage, threadId?: string): Promise<Draft> {
  const raw = buildRawMessage(msg);
  const body: Record<string, unknown> = { message: { raw, ...(threadId ? { threadId } : {}) } };
  return client.request("/users/me/drafts", { method: "POST", body: JSON.stringify(body) });
}

export async function updateDraft(client: GmailClient, id: string, msg: OutgoingMessage, threadId?: string): Promise<Draft> {
  const raw = buildRawMessage(msg);
  const body: Record<string, unknown> = { message: { raw, ...(threadId ? { threadId } : {}) } };
  return client.request(`/users/me/drafts/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(body) });
}

export async function sendDraft(client: GmailClient, id: string): Promise<FullMessage> {
  return client.request("/users/me/drafts/send", { method: "POST", body: JSON.stringify({ id }) });
}

export async function deleteDraft(client: GmailClient, id: string): Promise<void> {
  await client.request(`/users/me/drafts/${encodeURIComponent(id)}`, { method: "DELETE" });
}

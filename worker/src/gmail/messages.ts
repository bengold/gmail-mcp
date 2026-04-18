import type { GmailClient } from "./client";
import { buildRawMessage, type OutgoingMessage } from "./mime";

export interface MessageSummary {
  id: string;
  threadId: string;
  snippet?: string;
  labelIds?: string[];
  from?: string;
  to?: string;
  subject?: string;
  date?: string;
  unread?: boolean;
}

export interface MessagePart {
  partId?: string;
  mimeType?: string;
  filename?: string;
  headers?: { name: string; value: string }[];
  body?: { attachmentId?: string; size?: number; data?: string };
  parts?: MessagePart[];
}

export interface FullMessage {
  id: string;
  threadId: string;
  labelIds?: string[];
  snippet?: string;
  historyId?: string;
  internalDate?: string;
  sizeEstimate?: number;
  payload?: MessagePart;
}

function headerMap(headers?: { name: string; value: string }[]): Record<string, string> {
  const m: Record<string, string> = {};
  for (const h of headers ?? []) m[h.name.toLowerCase()] = h.value;
  return m;
}

export function extractHeader(msg: FullMessage, name: string): string | undefined {
  return headerMap(msg.payload?.headers)[name.toLowerCase()];
}

export function decodePartBody(part: MessagePart): string | null {
  if (!part.body?.data) return null;
  // Gmail uses base64url encoding.
  const b64 = part.body.data.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder("utf-8").decode(bytes);
}

export function findPart(part: MessagePart | undefined, predicate: (p: MessagePart) => boolean): MessagePart | null {
  if (!part) return null;
  if (predicate(part)) return part;
  for (const child of part.parts ?? []) {
    const found = findPart(child, predicate);
    if (found) return found;
  }
  return null;
}

export function extractBodyText(msg: FullMessage): { text?: string; html?: string } {
  const plain = findPart(msg.payload, (p) => p.mimeType === "text/plain" && !!p.body?.data);
  const html = findPart(msg.payload, (p) => p.mimeType === "text/html" && !!p.body?.data);
  return {
    text: plain ? decodePartBody(plain) ?? undefined : undefined,
    html: html ? decodePartBody(html) ?? undefined : undefined,
  };
}

export function listAttachments(msg: FullMessage): Array<{
  partId?: string;
  attachmentId?: string;
  filename: string;
  mimeType: string;
  size: number;
}> {
  const results: Array<{
    partId?: string;
    attachmentId?: string;
    filename: string;
    mimeType: string;
    size: number;
  }> = [];
  function walk(p?: MessagePart) {
    if (!p) return;
    if (p.filename && p.body?.attachmentId) {
      results.push({
        partId: p.partId,
        attachmentId: p.body.attachmentId,
        filename: p.filename,
        mimeType: p.mimeType ?? "application/octet-stream",
        size: p.body.size ?? 0,
      });
    }
    for (const child of p.parts ?? []) walk(child);
  }
  walk(msg.payload);
  return results;
}

export function summarize(msg: FullMessage): MessageSummary {
  return {
    id: msg.id,
    threadId: msg.threadId,
    snippet: msg.snippet,
    labelIds: msg.labelIds,
    from: extractHeader(msg, "From"),
    to: extractHeader(msg, "To"),
    subject: extractHeader(msg, "Subject"),
    date: extractHeader(msg, "Date"),
    unread: msg.labelIds?.includes("UNREAD") ?? false,
  };
}

export async function listMessages(
  client: GmailClient,
  params: { q?: string; labelIds?: string[]; maxResults?: number; pageToken?: string; includeSpamTrash?: boolean },
): Promise<{ messages: { id: string; threadId: string }[]; nextPageToken?: string; resultSizeEstimate?: number }> {
  const r = await client.request<{
    messages?: { id: string; threadId: string }[];
    nextPageToken?: string;
    resultSizeEstimate?: number;
  }>("/users/me/messages", {
    method: "GET",
    query: {
      q: params.q,
      labelIds: params.labelIds,
      maxResults: params.maxResults ?? 25,
      pageToken: params.pageToken,
      includeSpamTrash: params.includeSpamTrash ? "true" : undefined,
    },
  });
  return { messages: r.messages ?? [], nextPageToken: r.nextPageToken, resultSizeEstimate: r.resultSizeEstimate };
}

export async function getMessage(
  client: GmailClient,
  id: string,
  format: "full" | "metadata" | "minimal" | "raw" = "full",
): Promise<FullMessage> {
  return client.request<FullMessage>(`/users/me/messages/${encodeURIComponent(id)}`, {
    method: "GET",
    query: { format },
  });
}

export async function searchAndSummarize(
  client: GmailClient,
  params: { q?: string; labelIds?: string[]; maxResults?: number; pageToken?: string },
): Promise<{ results: MessageSummary[]; nextPageToken?: string }> {
  const list = await listMessages(client, params);
  const summaries = await Promise.all(
    list.messages.map(async (m) => {
      const full = await client.request<FullMessage>(`/users/me/messages/${m.id}`, {
        method: "GET",
        query: { format: "metadata", metadataHeaders: ["From", "To", "Subject", "Date"] },
      });
      return summarize(full);
    }),
  );
  return { results: summaries, nextPageToken: list.nextPageToken };
}

export async function sendMessage(
  client: GmailClient,
  msg: OutgoingMessage,
  threadId?: string,
): Promise<{ id: string; threadId: string; labelIds?: string[] }> {
  const raw = buildRawMessage(msg);
  const body: Record<string, unknown> = { raw };
  if (threadId) body.threadId = threadId;
  return client.request("/users/me/messages/send", { method: "POST", body: JSON.stringify(body) });
}

export async function modifyMessage(
  client: GmailClient,
  id: string,
  changes: { addLabelIds?: string[]; removeLabelIds?: string[] },
): Promise<FullMessage> {
  return client.request(`/users/me/messages/${encodeURIComponent(id)}/modify`, {
    method: "POST",
    body: JSON.stringify(changes),
  });
}

export async function batchModifyMessages(
  client: GmailClient,
  ids: string[],
  changes: { addLabelIds?: string[]; removeLabelIds?: string[] },
): Promise<void> {
  await client.request(`/users/me/messages/batchModify`, {
    method: "POST",
    body: JSON.stringify({ ids, ...changes }),
  });
}

export async function trashMessage(client: GmailClient, id: string): Promise<FullMessage> {
  return client.request(`/users/me/messages/${encodeURIComponent(id)}/trash`, { method: "POST" });
}

export async function untrashMessage(client: GmailClient, id: string): Promise<FullMessage> {
  return client.request(`/users/me/messages/${encodeURIComponent(id)}/untrash`, { method: "POST" });
}

export async function deleteMessage(client: GmailClient, id: string): Promise<void> {
  await client.request(`/users/me/messages/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function getProfile(
  client: GmailClient,
): Promise<{ emailAddress: string; messagesTotal: number; threadsTotal: number; historyId: string }> {
  return client.request("/users/me/profile", { method: "GET" });
}

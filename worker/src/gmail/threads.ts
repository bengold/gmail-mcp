import type { GmailClient } from "./client";
import type { FullMessage } from "./messages";

export interface Thread {
  id: string;
  snippet?: string;
  historyId?: string;
  messages?: FullMessage[];
}

export async function listThreads(
  client: GmailClient,
  params: { q?: string; labelIds?: string[]; maxResults?: number; pageToken?: string },
): Promise<{ threads: { id: string; snippet?: string; historyId?: string }[]; nextPageToken?: string }> {
  const r = await client.request<{
    threads?: { id: string; snippet?: string; historyId?: string }[];
    nextPageToken?: string;
  }>("/users/me/threads", {
    method: "GET",
    query: {
      q: params.q,
      labelIds: params.labelIds,
      maxResults: params.maxResults ?? 25,
      pageToken: params.pageToken,
    },
  });
  return { threads: r.threads ?? [], nextPageToken: r.nextPageToken };
}

export async function getThread(client: GmailClient, id: string, format: "full" | "metadata" | "minimal" = "full"): Promise<Thread> {
  return client.request(`/users/me/threads/${encodeURIComponent(id)}`, { method: "GET", query: { format } });
}

export async function modifyThread(
  client: GmailClient,
  id: string,
  changes: { addLabelIds?: string[]; removeLabelIds?: string[] },
): Promise<Thread> {
  return client.request(`/users/me/threads/${encodeURIComponent(id)}/modify`, {
    method: "POST",
    body: JSON.stringify(changes),
  });
}

export async function trashThread(client: GmailClient, id: string): Promise<Thread> {
  return client.request(`/users/me/threads/${encodeURIComponent(id)}/trash`, { method: "POST" });
}

export async function untrashThread(client: GmailClient, id: string): Promise<Thread> {
  return client.request(`/users/me/threads/${encodeURIComponent(id)}/untrash`, { method: "POST" });
}

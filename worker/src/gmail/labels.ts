import type { GmailClient } from "./client";

export interface Label {
  id: string;
  name: string;
  type?: "system" | "user";
  messageListVisibility?: "show" | "hide";
  labelListVisibility?: "labelShow" | "labelShowIfUnread" | "labelHide";
  color?: { textColor?: string; backgroundColor?: string };
  messagesTotal?: number;
  messagesUnread?: number;
  threadsTotal?: number;
  threadsUnread?: number;
}

export async function listLabels(client: GmailClient): Promise<Label[]> {
  const r = await client.request<{ labels?: Label[] }>("/users/me/labels", { method: "GET" });
  return r.labels ?? [];
}

export async function getLabel(client: GmailClient, id: string): Promise<Label> {
  return client.request(`/users/me/labels/${encodeURIComponent(id)}`, { method: "GET" });
}

export async function createLabel(
  client: GmailClient,
  params: {
    name: string;
    messageListVisibility?: "show" | "hide";
    labelListVisibility?: "labelShow" | "labelShowIfUnread" | "labelHide";
    color?: { textColor: string; backgroundColor: string };
  },
): Promise<Label> {
  return client.request("/users/me/labels", { method: "POST", body: JSON.stringify(params) });
}

export async function updateLabel(
  client: GmailClient,
  id: string,
  patch: Partial<Omit<Label, "id" | "type">>,
): Promise<Label> {
  return client.request(`/users/me/labels/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export async function deleteLabel(client: GmailClient, id: string): Promise<void> {
  await client.request(`/users/me/labels/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/** Resolve a label name to its id, optionally creating it if missing. */
export async function resolveLabelId(client: GmailClient, name: string, createIfMissing = false): Promise<string | null> {
  const labels = await listLabels(client);
  const match = labels.find((l) => l.name.toLowerCase() === name.toLowerCase());
  if (match) return match.id;
  if (!createIfMissing) return null;
  const created = await createLabel(client, { name });
  return created.id;
}

import type { GmailClient } from "./client";

export const INLINE_ATTACHMENT_CAP_BYTES = 1_000_000;

export interface AttachmentBody {
  size: number;
  data: string; // base64url-encoded
}

export async function getAttachment(
  client: GmailClient,
  messageId: string,
  attachmentId: string,
): Promise<AttachmentBody> {
  return client.request(
    `/users/me/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`,
    { method: "GET" },
  );
}

/** Convert Gmail's base64url-encoded attachment data to standard base64. */
export function toStandardBase64(urlSafe: string): string {
  let s = urlSafe.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4 !== 0) s += "=";
  return s;
}

export function decodeAttachmentBytes(att: AttachmentBody): Uint8Array {
  const binary = atob(toStandardBase64(att.data));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

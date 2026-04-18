import type { GmailClient } from "./client";
import { extractHeader, getMessage, sendMessage, type FullMessage } from "./messages";
import type { OutgoingMessage } from "./mime";

export interface UnsubscribeOptions {
  /** One-Click (RFC 8058). Only HTTPS URLs with List-Unsubscribe-Post get one-click. */
  mailto: string[];
  https: string[];
  oneClick: boolean;
  listId?: string;
  messageId: string;
  subject?: string;
  from?: string;
}

export function parseUnsubscribeHeaders(msg: FullMessage): UnsubscribeOptions {
  const raw = extractHeader(msg, "List-Unsubscribe") ?? "";
  const post = extractHeader(msg, "List-Unsubscribe-Post") ?? "";
  const listId = extractHeader(msg, "List-ID");

  const entries: string[] = [];
  // List-Unsubscribe values look like: <mailto:u@x>, <https://example.com/u?id=1>
  const re = /<([^>]+)>/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(raw)) !== null) entries.push(match[1].trim());

  const mailto = entries.filter((e) => e.toLowerCase().startsWith("mailto:")).map((e) => e.slice("mailto:".length));
  const https = entries.filter((e) => /^https:\/\//i.test(e));

  return {
    mailto,
    https,
    oneClick: /one-click/i.test(post),
    listId,
    messageId: msg.id,
    subject: extractHeader(msg, "Subject"),
    from: extractHeader(msg, "From"),
  };
}

export async function unsubscribeFromMessage(
  client: GmailClient,
  messageId: string,
  opts: { preferHttps?: boolean; fromAddress?: string } = {},
): Promise<{
  method: "one-click" | "mailto" | "https-manual" | "none";
  detail: string;
  headers: UnsubscribeOptions;
}> {
  const full = await getMessage(client, messageId, "full");
  const headers = parseUnsubscribeHeaders(full);

  if (headers.oneClick && headers.https.length > 0) {
    const url = headers.https[0];
    const resp = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "List-Unsubscribe=One-Click",
    });
    return {
      method: "one-click",
      detail: `POST ${url} → ${resp.status} ${resp.statusText}`,
      headers,
    };
  }

  if (!opts.preferHttps && headers.mailto.length > 0) {
    const raw = headers.mailto[0];
    const [addr, queryString] = raw.split("?", 2);
    const params = new URLSearchParams(queryString ?? "");
    const subject = params.get("subject") ?? "unsubscribe";
    const body = params.get("body") ?? "unsubscribe";
    const msg: OutgoingMessage = {
      to: [addr],
      from: opts.fromAddress,
      subject,
      text: body,
    };
    const sent = await sendMessage(client, msg);
    return {
      method: "mailto",
      detail: `Sent unsubscribe mail to ${addr} (message id ${sent.id})`,
      headers,
    };
  }

  if (headers.https.length > 0) {
    return {
      method: "https-manual",
      detail: `No List-Unsubscribe-Post: the sender did not opt into RFC 8058 one-click. Open this URL in a browser to unsubscribe: ${headers.https[0]}`,
      headers,
    };
  }

  return {
    method: "none",
    detail:
      "This message has no List-Unsubscribe header. Consider replying to the sender, filtering to trash, or marking as spam.",
    headers,
  };
}

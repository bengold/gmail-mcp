// Minimal RFC 5322 + RFC 2045 MIME builder. Designed for Gmail `messages.send`.
// Produces base64url-encoded raw messages. Supports plain/html body, CC/BCC,
// attachments (multipart/mixed), and reply headers.

export interface OutgoingAttachment {
  filename: string;
  mimeType: string;
  // base64 (standard, NOT base64url) content
  dataBase64: string;
}

export interface OutgoingMessage {
  to: string[];
  cc?: string[];
  bcc?: string[];
  from?: string;
  subject: string;
  text?: string;
  html?: string;
  replyTo?: string;
  inReplyTo?: string;
  references?: string[];
  attachments?: OutgoingAttachment[];
}

function randomBoundary(prefix: string): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `----=_${prefix}_${hex}`;
}

function encodeHeaderValue(value: string): string {
  // RFC 2047 encoded-word for non-ASCII header content.
  if (/^[\x20-\x7E]*$/.test(value)) return value;
  const b64 = base64EncodeUtf8(value);
  return `=?UTF-8?B?${b64}?=`;
}

function base64EncodeUtf8(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function wrapBase64(value: string, width = 76): string {
  const lines: string[] = [];
  for (let i = 0; i < value.length; i += width) lines.push(value.slice(i, i + width));
  return lines.join("\r\n");
}

function headerLine(name: string, value: string): string {
  return `${name}: ${encodeHeaderValue(value)}`;
}

function addressList(name: string, addrs?: string[]): string | null {
  if (!addrs || addrs.length === 0) return null;
  return headerLine(name, addrs.join(", "));
}

function buildTextPart(text: string): string {
  const headers = [
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
  ];
  return headers.join("\r\n") + "\r\n\r\n" + wrapBase64(base64EncodeUtf8(text));
}

function buildHtmlPart(html: string): string {
  const headers = [
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
  ];
  return headers.join("\r\n") + "\r\n\r\n" + wrapBase64(base64EncodeUtf8(html));
}

function buildAttachmentPart(att: OutgoingAttachment): string {
  const headers = [
    `Content-Type: ${att.mimeType}; name="${att.filename.replace(/"/g, "")}"`,
    "Content-Transfer-Encoding: base64",
    `Content-Disposition: attachment; filename="${att.filename.replace(/"/g, "")}"`,
  ];
  return headers.join("\r\n") + "\r\n\r\n" + wrapBase64(att.dataBase64);
}

function buildAlternative(msg: OutgoingMessage): string {
  const hasText = !!msg.text;
  const hasHtml = !!msg.html;
  if (hasText && hasHtml) {
    const boundary = randomBoundary("ALT");
    const parts = [
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
      "",
      `--${boundary}`,
      buildTextPart(msg.text!),
      `--${boundary}`,
      buildHtmlPart(msg.html!),
      `--${boundary}--`,
      "",
    ];
    return parts.join("\r\n");
  }
  if (hasHtml) return buildHtmlPart(msg.html!);
  return buildTextPart(msg.text ?? "");
}

/** Build an RFC 5322 message and return it base64url-encoded. */
export function buildRawMessage(msg: OutgoingMessage): string {
  const headers: string[] = [];
  headers.push("MIME-Version: 1.0");
  if (msg.from) headers.push(headerLine("From", msg.from));
  headers.push(addressList("To", msg.to)!);
  const cc = addressList("Cc", msg.cc);
  if (cc) headers.push(cc);
  const bcc = addressList("Bcc", msg.bcc);
  if (bcc) headers.push(bcc);
  if (msg.replyTo) headers.push(headerLine("Reply-To", msg.replyTo));
  headers.push(headerLine("Subject", msg.subject));
  if (msg.inReplyTo) headers.push(`In-Reply-To: ${msg.inReplyTo}`);
  if (msg.references && msg.references.length) {
    headers.push(`References: ${msg.references.join(" ")}`);
  }

  const body = msg.attachments && msg.attachments.length > 0
    ? buildMultipart(msg)
    : buildAlternative(msg);

  const raw = headers.join("\r\n") + "\r\n" + body;
  return base64UrlEncodeBytes(new TextEncoder().encode(raw));
}

function buildMultipart(msg: OutgoingMessage): string {
  const boundary = randomBoundary("MIX");
  const parts = [`Content-Type: multipart/mixed; boundary="${boundary}"`, ""];
  parts.push(`--${boundary}`);
  parts.push(buildAlternative(msg));
  for (const att of msg.attachments ?? []) {
    parts.push(`--${boundary}`);
    parts.push(buildAttachmentPart(att));
  }
  parts.push(`--${boundary}--`);
  parts.push("");
  return parts.join("\r\n");
}

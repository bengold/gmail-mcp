import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { McpAgent } from "agents/mcp";
import { z } from "zod";

import type { GmailProps, WorkerEnv } from "./types";
import { GmailClient, GmailApiError } from "./gmail/client";
import {
  batchModifyMessages,
  deleteMessage,
  extractBodyText,
  extractHeader,
  getMessage,
  getProfile,
  listAttachments,
  modifyMessage,
  searchAndSummarize,
  sendMessage,
  summarize,
  trashMessage,
  untrashMessage,
  type FullMessage,
} from "./gmail/messages";
import { getThread, listThreads, modifyThread, trashThread, untrashThread } from "./gmail/threads";
import {
  createDraft,
  deleteDraft,
  getDraft,
  listDrafts,
  sendDraft,
  updateDraft,
} from "./gmail/drafts";
import {
  createLabel,
  deleteLabel,
  listLabels,
  resolveLabelId,
  updateLabel,
} from "./gmail/labels";
import {
  INLINE_ATTACHMENT_CAP_BYTES,
  decodeAttachmentBytes,
  getAttachment,
  toStandardBase64,
} from "./gmail/attachments";
import { unsubscribeFromMessage } from "./gmail/unsubscribe";
import { errorResult, textResult } from "./utils";

interface CachedToken {
  accessToken: string;
  expiresAt: number;
}

const RECIPIENTS = z.array(z.string().min(3));
const ATTACHMENT_SCHEMA = z.object({
  filename: z.string().min(1),
  mimeType: z.string().default("application/octet-stream"),
  dataBase64: z.string().describe("Attachment content as standard base64 (not base64url)."),
});

const OUTGOING_SCHEMA = {
  to: RECIPIENTS.describe("Recipient email addresses."),
  cc: RECIPIENTS.optional(),
  bcc: RECIPIENTS.optional(),
  subject: z.string().describe("Email subject line."),
  text: z.string().optional().describe("Plain-text body."),
  html: z.string().optional().describe("HTML body; if both text and html are supplied a multipart/alternative is sent."),
  attachments: z.array(ATTACHMENT_SCHEMA).optional(),
};

export class GmailMCP extends McpAgent<WorkerEnv, unknown, GmailProps> {
  server = new McpServer({ name: "gmail-mcp", version: "0.1.0" });

  private gmail(): GmailClient {
    const cached = this.cachedToken();
    const props: GmailProps = cached
      ? { ...this.props!, accessToken: cached.accessToken, accessTokenExpiresAt: cached.expiresAt }
      : this.props!;
    return new GmailClient(props, this.env, (token, expiresAt) => this.storeToken(token, expiresAt));
  }

  private cachedToken(): CachedToken | null {
    const s = (this as unknown as { _cachedToken?: CachedToken })._cachedToken;
    return s ?? null;
  }

  private storeToken(accessToken: string, expiresAt: number): void {
    (this as unknown as { _cachedToken?: CachedToken })._cachedToken = { accessToken, expiresAt };
  }

  async init(): Promise<void> {
    const self = this;

    function wrap<T>(fn: () => Promise<T>) {
      return async () => {
        try {
          return textResult(await fn());
        } catch (err) {
          if (err instanceof GmailApiError) return errorResult(`Gmail API ${err.status}: ${err.body}`);
          return errorResult(err instanceof Error ? err.message : String(err));
        }
      };
    }

    // -------- Profile / identity --------
    this.server.tool(
      "gmail_whoami",
      "Return the authenticated Gmail account profile (email, totals).",
      {},
      wrap(async () => await getProfile(self.gmail())),
    );

    // -------- Read & search --------
    this.server.tool(
      "gmail_search",
      "Search Gmail using the standard query syntax (e.g. 'from:alice is:unread newer_than:7d'). Returns message summaries with From/Subject/Date.",
      {
        q: z.string().optional().describe("Gmail search query. Empty = all mail."),
        labelIds: z.array(z.string()).optional().describe("Restrict to these label IDs."),
        maxResults: z.number().int().min(1).max(100).default(25),
        pageToken: z.string().optional(),
      },
      async (args) =>
        wrap(async () => await searchAndSummarize(self.gmail(), args))(),
    );

    this.server.tool(
      "gmail_get_message",
      "Fetch a single message with headers, body text, HTML, and attachment metadata.",
      {
        id: z.string().describe("Gmail message id."),
        format: z.enum(["full", "metadata", "minimal"]).default("full"),
      },
      async ({ id, format }) =>
        wrap(async () => {
          const msg = await getMessage(self.gmail(), id, format);
          const { text, html } = extractBodyText(msg);
          return {
            ...summarize(msg),
            historyId: msg.historyId,
            internalDate: msg.internalDate,
            sizeEstimate: msg.sizeEstimate,
            body: { text, html },
            attachments: listAttachments(msg),
          };
        })(),
    );

    this.server.tool(
      "gmail_list_threads",
      "List conversation threads matching a query.",
      {
        q: z.string().optional(),
        labelIds: z.array(z.string()).optional(),
        maxResults: z.number().int().min(1).max(100).default(25),
        pageToken: z.string().optional(),
      },
      async (args) => wrap(async () => await listThreads(self.gmail(), args))(),
    );

    this.server.tool(
      "gmail_get_thread",
      "Fetch a full conversation thread and all its messages.",
      { id: z.string(), format: z.enum(["full", "metadata", "minimal"]).default("full") },
      async ({ id, format }) =>
        wrap(async () => {
          const t = await getThread(self.gmail(), id, format);
          const messages = (t.messages ?? []).map((m: FullMessage) => ({
            ...summarize(m),
            body: extractBodyText(m),
            attachments: listAttachments(m),
          }));
          return { id: t.id, snippet: t.snippet, messages };
        })(),
    );

    // -------- Send / reply / forward / draft --------
    this.server.tool(
      "gmail_send",
      "Send a new email.",
      OUTGOING_SCHEMA,
      async (args) =>
        wrap(async () => await sendMessage(self.gmail(), { ...args, from: self.props?.email }))(),
    );

    this.server.tool(
      "gmail_reply",
      "Reply to a message. Preserves threading (In-Reply-To + References + threadId).",
      {
        messageId: z.string().describe("ID of the message you're replying to."),
        text: z.string().optional(),
        html: z.string().optional(),
        replyAll: z.boolean().default(false),
        attachments: z.array(ATTACHMENT_SCHEMA).optional(),
      },
      async ({ messageId, text, html, replyAll, attachments }) =>
        wrap(async () => {
          const parent = await getMessage(self.gmail(), messageId, "metadata");
          const parentMessageId = extractHeader(parent, "Message-ID");
          const prevRefs = extractHeader(parent, "References") ?? "";
          const fromHeader = extractHeader(parent, "From") ?? "";
          const toHeader = extractHeader(parent, "To") ?? "";
          const ccHeader = extractHeader(parent, "Cc") ?? "";
          const subject = extractHeader(parent, "Subject") ?? "";

          const replyTo = [fromHeader].filter(Boolean);
          const cc = replyAll
            ? [...toHeader.split(",").map((s) => s.trim()).filter(Boolean), ...ccHeader.split(",").map((s) => s.trim()).filter(Boolean)]
                .filter((addr) => self.props?.email && !addr.toLowerCase().includes(self.props.email.toLowerCase()))
            : undefined;

          const references = [prevRefs, parentMessageId].filter(Boolean).join(" ").trim().split(/\s+/).filter(Boolean);

          return await sendMessage(
            self.gmail(),
            {
              to: replyTo,
              cc,
              subject: subject.startsWith("Re:") ? subject : `Re: ${subject}`,
              text,
              html,
              attachments,
              from: self.props?.email,
              inReplyTo: parentMessageId,
              references: references.length ? references : undefined,
            },
            parent.threadId,
          );
        })(),
    );

    this.server.tool(
      "gmail_forward",
      "Forward a message (optionally with a prepended comment).",
      {
        messageId: z.string(),
        to: RECIPIENTS,
        cc: RECIPIENTS.optional(),
        comment: z.string().optional(),
        attachments: z.array(ATTACHMENT_SCHEMA).optional(),
      },
      async ({ messageId, to, cc, comment, attachments }) =>
        wrap(async () => {
          const parent = await getMessage(self.gmail(), messageId, "full");
          const { text: parentText, html: parentHtml } = extractBodyText(parent);
          const subject = extractHeader(parent, "Subject") ?? "";
          const from = extractHeader(parent, "From") ?? "";
          const date = extractHeader(parent, "Date") ?? "";
          const quotedText = `${comment ? comment + "\n\n" : ""}---------- Forwarded message ----------\nFrom: ${from}\nDate: ${date}\nSubject: ${subject}\n\n${parentText ?? ""}`;
          const quotedHtml = parentHtml
            ? `${comment ? `<p>${comment}</p>` : ""}<hr><p><b>Forwarded message</b><br>From: ${from}<br>Date: ${date}<br>Subject: ${subject}</p>${parentHtml}`
            : undefined;

          return await sendMessage(self.gmail(), {
            to,
            cc,
            subject: subject.startsWith("Fwd:") ? subject : `Fwd: ${subject}`,
            text: quotedText,
            html: quotedHtml,
            attachments,
            from: self.props?.email,
          });
        })(),
    );

    // -------- Drafts --------
    this.server.tool("gmail_list_drafts", "List drafts in the mailbox.", {
      maxResults: z.number().int().min(1).max(100).default(25),
      pageToken: z.string().optional(),
      q: z.string().optional(),
    }, async (args) => wrap(async () => await listDrafts(self.gmail(), args))());

    this.server.tool("gmail_get_draft", "Fetch a draft by id.", { id: z.string() }, async ({ id }) =>
      wrap(async () => await getDraft(self.gmail(), id))(),
    );

    this.server.tool(
      "gmail_create_draft",
      "Create a new draft (not sent).",
      OUTGOING_SCHEMA,
      async (args) =>
        wrap(async () => await createDraft(self.gmail(), { ...args, from: self.props?.email }))(),
    );

    this.server.tool(
      "gmail_update_draft",
      "Replace the content of an existing draft.",
      { id: z.string(), ...OUTGOING_SCHEMA },
      async ({ id, ...rest }) =>
        wrap(async () => await updateDraft(self.gmail(), id, { ...rest, from: self.props?.email }))(),
    );

    this.server.tool("gmail_send_draft", "Send an existing draft.", { id: z.string() }, async ({ id }) =>
      wrap(async () => await sendDraft(self.gmail(), id))(),
    );

    this.server.tool("gmail_delete_draft", "Delete a draft.", { id: z.string() }, async ({ id }) =>
      wrap(async () => {
        await deleteDraft(self.gmail(), id);
        return { deleted: id };
      })(),
    );

    // -------- Labels & organization --------
    this.server.tool("gmail_list_labels", "List all labels (system + user).", {}, wrap(async () => await listLabels(self.gmail())));

    this.server.tool(
      "gmail_create_label",
      "Create a new user label.",
      {
        name: z.string().min(1),
        messageListVisibility: z.enum(["show", "hide"]).optional(),
        labelListVisibility: z.enum(["labelShow", "labelShowIfUnread", "labelHide"]).optional(),
      },
      async (args) => wrap(async () => await createLabel(self.gmail(), args))(),
    );

    this.server.tool(
      "gmail_update_label",
      "Rename or reconfigure a label.",
      {
        id: z.string(),
        name: z.string().optional(),
        messageListVisibility: z.enum(["show", "hide"]).optional(),
        labelListVisibility: z.enum(["labelShow", "labelShowIfUnread", "labelHide"]).optional(),
      },
      async ({ id, ...patch }) => wrap(async () => await updateLabel(self.gmail(), id, patch))(),
    );

    this.server.tool("gmail_delete_label", "Delete a label by id.", { id: z.string() }, async ({ id }) =>
      wrap(async () => {
        await deleteLabel(self.gmail(), id);
        return { deleted: id };
      })(),
    );

    this.server.tool(
      "gmail_modify_labels",
      "Add and/or remove labels on a single message. Common operations: archive = remove INBOX; mark read = remove UNREAD; star = add STARRED; mute = add MUTED.",
      {
        id: z.string(),
        addLabelIds: z.array(z.string()).optional(),
        removeLabelIds: z.array(z.string()).optional(),
        addLabelNames: z.array(z.string()).optional().describe("Label names to add (resolved to IDs, created if missing)."),
        removeLabelNames: z.array(z.string()).optional(),
      },
      async ({ id, addLabelIds, removeLabelIds, addLabelNames, removeLabelNames }) =>
        wrap(async () => {
          const client = self.gmail();
          const add = [...(addLabelIds ?? [])];
          for (const name of addLabelNames ?? []) {
            const resolved = await resolveLabelId(client, name, true);
            if (resolved) add.push(resolved);
          }
          const remove = [...(removeLabelIds ?? [])];
          for (const name of removeLabelNames ?? []) {
            const resolved = await resolveLabelId(client, name, false);
            if (resolved) remove.push(resolved);
          }
          return await modifyMessage(client, id, { addLabelIds: add, removeLabelIds: remove });
        })(),
    );

    this.server.tool(
      "gmail_batch_modify_labels",
      "Apply the same label changes to up to 1000 messages at once.",
      {
        ids: z.array(z.string()).min(1).max(1000),
        addLabelIds: z.array(z.string()).optional(),
        removeLabelIds: z.array(z.string()).optional(),
      },
      async ({ ids, addLabelIds, removeLabelIds }) =>
        wrap(async () => {
          await batchModifyMessages(self.gmail(), ids, { addLabelIds, removeLabelIds });
          return { modified: ids.length };
        })(),
    );

    this.server.tool(
      "gmail_modify_thread_labels",
      "Add/remove labels on an entire thread (all messages).",
      {
        id: z.string(),
        addLabelIds: z.array(z.string()).optional(),
        removeLabelIds: z.array(z.string()).optional(),
      },
      async (args) => wrap(async () => await modifyThread(self.gmail(), args.id, { addLabelIds: args.addLabelIds, removeLabelIds: args.removeLabelIds }))(),
    );

    this.server.tool("gmail_trash", "Move a message to Trash.", { id: z.string() }, async ({ id }) =>
      wrap(async () => await trashMessage(self.gmail(), id))(),
    );
    this.server.tool("gmail_untrash", "Restore a message from Trash.", { id: z.string() }, async ({ id }) =>
      wrap(async () => await untrashMessage(self.gmail(), id))(),
    );
    this.server.tool("gmail_delete", "Permanently delete a message. This cannot be undone.", { id: z.string() }, async ({ id }) =>
      wrap(async () => {
        await deleteMessage(self.gmail(), id);
        return { deleted: id };
      })(),
    );
    this.server.tool("gmail_trash_thread", "Move an entire thread to Trash.", { id: z.string() }, async ({ id }) =>
      wrap(async () => await trashThread(self.gmail(), id))(),
    );
    this.server.tool("gmail_untrash_thread", "Restore a thread from Trash.", { id: z.string() }, async ({ id }) =>
      wrap(async () => await untrashThread(self.gmail(), id))(),
    );

    // -------- Attachments --------
    this.server.tool(
      "gmail_get_attachment",
      `Download an attachment. Returns base64 content inline when under ${INLINE_ATTACHMENT_CAP_BYTES} bytes; otherwise returns metadata only.`,
      { messageId: z.string(), attachmentId: z.string(), filename: z.string().optional() },
      async ({ messageId, attachmentId, filename }) =>
        wrap(async () => {
          const att = await getAttachment(self.gmail(), messageId, attachmentId);
          if (att.size > INLINE_ATTACHMENT_CAP_BYTES) {
            return {
              attachmentId,
              messageId,
              filename,
              size: att.size,
              inline: false,
              hint: `Attachment too large (${att.size} bytes) to return inline. Re-request from a client that can stream, or use Gmail UI to download.`,
            };
          }
          return {
            attachmentId,
            messageId,
            filename,
            size: att.size,
            inline: true,
            base64: toStandardBase64(att.data),
          };
        })(),
    );

    // -------- Unsubscribe --------
    this.server.tool(
      "gmail_unsubscribe",
      "Unsubscribe from a message's mailing list. Prefers RFC 8058 one-click (HTTPS POST); falls back to sending the mailto: command; otherwise returns the unsubscribe URL for the user to open manually.",
      {
        messageId: z.string().describe("Id of the mailing-list message to unsubscribe from."),
        preferHttps: z.boolean().default(false).describe("If true, skip mailto unsubscribe even when no one-click is available."),
      },
      async ({ messageId, preferHttps }) =>
        wrap(async () => await unsubscribeFromMessage(self.gmail(), messageId, { preferHttps, fromAddress: self.props?.email }))(),
    );

    this.server.tool(
      "gmail_inspect_unsubscribe",
      "Return the List-Unsubscribe info for a message without taking any action.",
      { messageId: z.string() },
      async ({ messageId }) =>
        wrap(async () => {
          const full = await getMessage(self.gmail(), messageId, "metadata");
          const { parseUnsubscribeHeaders } = await import("./gmail/unsubscribe");
          return parseUnsubscribeHeaders(full);
        })(),
    );
  }
}

// decoded is unused but keeps the util exported for consumers that import from here.
export { decodeAttachmentBytes };

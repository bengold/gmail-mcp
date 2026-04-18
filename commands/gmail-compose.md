---
description: Compose an email, save it as a draft, and show it for review before sending
argument-hint: "<natural-language description of the email>"
allowed-tools: ["mcp__gmail__gmail_create_draft", "mcp__gmail__gmail_get_draft", "mcp__gmail__gmail_send_draft", "mcp__gmail__gmail_delete_draft"]
---

Compose an email based on: "$ARGUMENTS".

Steps:
1. From the description, extract: recipients (To/Cc/Bcc), subject, tone, any key points that must be included.
2. If recipients or subject are ambiguous, ask the user before proceeding.
3. Draft a concise, well-formatted plain-text body. Keep paragraphs short. Don't over-format.
4. Call `mcp__gmail__gmail_create_draft` with the composed message.
5. Show the draft (To, Cc, Subject, Body) back to the user and ask:
   - "Send it now?" → call `mcp__gmail__gmail_send_draft`
   - "Edit" → revise and create a new draft, then delete the old one with `mcp__gmail__gmail_delete_draft`
   - "Keep as draft" → leave it in Drafts

Never send without explicit confirmation.

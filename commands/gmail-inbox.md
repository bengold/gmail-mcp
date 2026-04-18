---
description: Show the most recent unread messages in the Gmail inbox
argument-hint: "[count]"
allowed-tools: ["mcp__gmail__gmail_search"]
---

Call `mcp__gmail__gmail_search` with `q: "in:inbox is:unread"` and `maxResults: ${1:-20}`.

Render a compact table with: date · from · subject · snippet · message id.

Do not call any other tools. Do not modify or send anything.

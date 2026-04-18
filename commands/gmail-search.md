---
description: Search Gmail using the standard query syntax
argument-hint: "<gmail query>"
allowed-tools: ["mcp__gmail__gmail_search", "mcp__gmail__gmail_get_message"]
---

Use `mcp__gmail__gmail_search` with `q: "$ARGUMENTS"` and `maxResults: 25`.

Gmail query cheat-sheet:
- `from:alice@x.com` · `to:me` · `subject:"launch plan"`
- `is:unread` · `is:starred` · `has:attachment` · `larger:5M`
- `newer_than:7d` · `older_than:1y` · `after:2026/01/01`
- `label:work` · `category:promotions` · `in:anywhere`

Return top results as a table (date · from · subject · id). If the user asks for detail on a specific result, follow up with `mcp__gmail__gmail_get_message`.

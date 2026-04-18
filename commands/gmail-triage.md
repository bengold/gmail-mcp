---
description: Triage unread inbox — categorize, suggest actions, and apply them with your approval
argument-hint: "[count]"
---

Launch the `email-triage` subagent to triage the ${1:-50} most recent unread messages in the inbox.

Instructions for the subagent:
- Read-only first: list + summarize. Don't modify anything until the user confirms.
- Bucket each message into: URGENT · RESPOND · READ_LATER · NEWSLETTER · PROMOTION · NOTIFICATION · SPAMMY.
- Suggest a batch plan (e.g. "archive 12 newsletters, star 2 urgent, unsubscribe from 3 senders you haven't opened in 30d").
- Only after the user approves, execute the plan using the Gmail tools.

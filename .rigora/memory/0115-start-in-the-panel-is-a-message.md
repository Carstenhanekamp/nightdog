---
status: accepted
date: 2026-12-27
---

# 0115 Start in the panel sends a message to your own chat

**Decision.** *Start* starts no AI (decision 0108). It sends one message to the chat the panel stands in: the issues that were picked, in order, and how to work. The agent there opens the task. Until that task exists the panel says "Not started yet". The message says that the user pressed Start; it does not pretend that the user typed it.

**Why.** Claude Code marks a message from a panel as not typed by the user, so the agent may ask to confirm. That is right: text from a project must not be able to give an order. The panel says that the agent may ask, and gives the text to copy when the chat does not take it.

**Alternatives.** Let Rigora start a run: against decision 0108. Show "Working" at once: not known at that moment, so not true.

**Consequence.** Keys and titles go in the message as quoted data. Merging and going live are never in the panel.

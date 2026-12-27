---
status: accepted
date: 2026-12-27
---

# 0114 The panel in the chat is a sixteenth tool, only for clients that can show it

**Decision.** `rigora_show_issues` opens the panel in the chat (plan 0077). The server registers it only when the client says at the start that it can show MCP Apps views. It comes on top of the fifteen tools of a profile (decision 0068) and follows the switch of `rigora_list_issues`. The panel's own tool, `rigora_panel`, is marked for the panel only, so the agent does not see it.

**Why.** Claude Code in a terminal shows no views, so there the tool would only cost context. A view on `rigora_list_issues` itself would open a panel each time the agent looks for itself.

**Alternatives.** Switch another tool off in Build: then `/packages` needs a switch. A panel on `rigora_list_issues`: see above.

**Consequence.** The list of tools differs per client. The text version of the same steps has to stay complete, and a test covers both.

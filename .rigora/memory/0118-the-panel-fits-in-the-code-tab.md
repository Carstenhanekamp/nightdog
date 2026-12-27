---
status: accepted
date: 2026-12-27
---

# 0118 The panel fits in 280 px, and its data also goes as text

**Decision.** On a wide screen the panel in the chat is 280 px high. A long explanation goes on behind *Next*, the list shows five issues at a time, and the other steps at most seven rows. The answer of `rigora_panel` holds the same data twice: as `structuredContent` and as JSON in the text. The address of the page changes with the page; an older address gives the page of now.

**Why.** The first try in the Code tab of Claude Desktop (app 20.3155, Claude Code 2.1.358) showed two things that no test had shown. The app folds a panel above 280 px and lays a see-through *Show more* over the text and the buttons. And when the panel itself calls a tool, only the text of the answer arrived, so *Start* stopped with an error. The second try showed the old page with the new server: the app keeps a page by its address.

**Alternatives.** Scrolling inside the panel: against the design. Keep the height and accept the fold: *Start* is then out of sight.

**Consequence.** 280 is read from the app and is not documented, so it can change. A narrow panel is still folded. `rigora_panel` is marked as only for the panel; a client that ignores that mark gives its agent the longer text.

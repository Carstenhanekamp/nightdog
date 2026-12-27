---
status: approved
step: build
branch: feat/structure-map-first
---

# Plan 0079: Structure opens on the map

Approved by the maintainer in chat on 2026-12-27.

## Goal

The builder knows at once what they look at: the whole app, or one page of it.

## Steps

1. Structure opens on the map. A page opens from the map, with the crumbs *project › Structure › /journal*; *Structure* leads back to the map. The switch Graph, List, Map goes.
2. *List* goes. What only the list showed (HTTP methods, client or server) is already in the graph and Details; check this before removing it.
3. The counts in the top bar are about what is shown: the app on the map, the page on a page.
4. Details starts with one plain sentence made from the index, such as *Shows 4 components and reads posts and site-settings*. Never a guess: when something could not be traced, the sentence does not claim to be complete.
5. A small legend for the lines: solid, dashed (*browser to server*) and dark (*path to the selection*). Only the kinds that are drawn.
6. Links from other screens (Components) still open the page with the component selected. *Changed only* stays on a page.
7. Docs: `docs/screens/structure.md`.

## Done when

- Tests for the sentence (none, one, many, not traced) and for which view opens.
- Keyboard: from the map to a page and back.
- Loading, empty and error states; light, dark and narrow.

## Out of scope

- Changes to the index or to `rigora_get_structure`.

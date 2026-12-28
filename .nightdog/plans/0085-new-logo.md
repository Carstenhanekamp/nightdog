---
status: approved
step: build
branch: claude/dog-interaction-logo-aaa22e
---

# Plan 0085: The new logo in the app

## Goal

The app, the README and the MCP panel carry the same mark as the website: a dog head in profile (decision 0128). The round letter in front of the project name goes: it adds nothing.

## Where the old mark is

| Place | Now | Change |
|---|---|---|
| `apps/desktop/src-tauri/icons/` | the old dog, from the front | `icon.svg` keeps its tile and gets the new head; the PNG, ICNS and ICO files are made from it |
| `docs/brand/nightdog-wordmark*.png` | icon tile and name, no source | same size and names, now with an SVG source |
| `packages/mcp/src/panel/panel.html` | the R of the old name | the new mark on its tile |
| `apps/desktop/index.html` | no favicon | `public/favicon.svg` |
| `packages/ui/src/Sidebar.tsx` | round badge with the first letter of the project | removed; the name lines up with the labels below it |
| `docs/screenshots/` | all ten show that badge | taken again |

The mark itself is `docs/brand/nightdog-mark.svg`, and `nightdog-mark-small.svg` without the eye for small sizes. In the icon files up to 48 px the head is also larger on its tile, or it blurs.

## Not changed

- The menu bar icon: a ring and dots that show the status, not a logo
- The initials of the user on the account card
- Component previews: they show the user's own component

## Done when

- [x] No old mark left in the app, README or panel
- [x] The icon reads at 16, 32 and 128 px
- [x] Guard, typecheck and tests green

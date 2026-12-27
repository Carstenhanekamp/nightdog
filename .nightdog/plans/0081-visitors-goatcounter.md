---
status: approved
step: build
branch: feat/visitors-goatcounter
---

# Plan 0081: GoatCounter as the easy start for Visitors

Approved by the maintainer in chat on 2026-12-27.

## Goal

A builder without a server gets visitor numbers for free. Rybbit stays for who already runs it.

## Steps

1. An adapter for GoatCounter's API (`/api/v0`, Bearer key, 4 requests per second): visitors per day, pages and sources, with recorded, made-up answers in `fixtures/goatcounter/`.
2. `visitors` in `.rigora/config.json` gets a `provider`; a config without one is Rybbit, so existing connections keep working. The key goes in the keychain as `goatcounter:<address>`.
3. The empty screen offers GoatCounter first and *I already use Rybbit* second. The user makes the account themselves; Rigora opens the page.
4. A recipe for the tracking script, installed from this screen with the dialog of plan 0078.
5. Only numbers the service gives. What GoatCounter does not measure (bounce rate, visit duration) is left out, not shown as 0.
6. `rigora_visitors` answers for both. Docs: `docs/screens/visitors.md`.

## Done when

- Tests for the adapter, an old config, a refused key and the rate limit.
- Loading, empty and error states; light, dark and narrow.

## Out of scope

- Umami, Cloudflare, Vercel and PostHog: detected, not read. A tracker of our own.

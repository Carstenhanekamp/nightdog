---
status: accepted
date: 2026-12-27
---

# 0125 The GoatCounter address and domains stand in the component

**Decision.** The recipe writes the GoatCounter address and the production domains into `components/GoatCounter.tsx`. There is no environment variable. Rigora shows all numbers itself, so GoatCounter's own dashboard is not needed.

**Why.** Both are public: every visitor sees the address. A variable has to be set at the host before anything counts, and staging often gets the same one and is then counted too.

**Alternatives.** `NEXT_PUBLIC_GOATCOUNTER_URL`: one more step outside Rigora. No list of domains: preview and staging visits end up in the numbers.

**Consequence.** A new domain has to be added to `HOSTS` in the component, or its visits are not counted.

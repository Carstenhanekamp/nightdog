---
status: accepted
date: 2026-12-31
---

# 0143 A look from outside needs no proof, the look as a search engine does

**Decision.** *Seen from outside* (plan 0096, step 4) reads the sitemap and at most 120 public pages of the project's own site, on a click, without the proof file. It asks only for addresses that the site itself names, with Nightdog's own name, and at most 200 times in three minutes. The second look, with the name of Google's crawler, goes through the client that only opens after the proof file of the live check was seen (decision 0135).

**Why.** Findability already reads the same pages the same way, and a check that first needs a deploy is not used on the day it matters. Saying to be Google is another thing: a site can take it for an attack, so that is only done to a site that is proven to be the user's.

**Alternatives.** Proof for everything: safer on paper, but it guards nothing that a visitor cannot do. No look as a search engine: misses pages that are hidden from visitors, which is the usual way to keep the owner from noticing.

**Consequence.** Without the proof file the card says that it did not look as a search engine. A firewall may refuse someone who only says to be Google, and pages that are shown to Google's own network addresses alone stay unseen.

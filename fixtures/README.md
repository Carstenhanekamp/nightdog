# Fixtures

- `example-shop/`: a tiny Next.js + Payload project used by tests. Not a real client.
- `data-paths/`: a tiny Next.js + Payload project for the data paths tests (plan 0067): barrels, helpers, server actions, deep components. Not a real client.
- `docs-check/`: a tiny project whose README, AGENTS.md and `docs/` hold one mistake of each kind, next to what must stay quiet (plan 0074). Its "deleted" files are added and removed by the test.
- `payload/`: Payload REST answers (posts list, one post with Lexical rich text) for the blog and content tests. Made-up content.
- `findability/`: recorded PageSpeed Insights answers (lab and field) for a made-up site.
- `rybbit/`: Rybbit API answers (overview, time series, top pages and referrers) with made-up numbers, for the visitors tests.
- `bing/`: Bing Webmaster API answers (sites, daily traffic, weekly query and page rows) in the documented JSON shape, with made-up numbers for voorbeeld.nl.
- `semgrep-rules/`: made-up code for Nightdog's own Semgrep rules (plan 0088). In `bad/` each line that ends in `// finds` must be found by the rule with the name of the file (or the rule named after it); `ok/` is the safe version and must stay quiet. Nothing here runs.

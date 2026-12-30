---
name: ship
description: Use when a Nightdog change is ready to merge. Opens a PR to main with the template filled in; merging needs green checks and the maintainer.
---

# Ship

1. Push the branch and open a PR to `main` with the template filled in, linking the plan.
2. Wait for CI (`repo guard`, `secret scan`, tests on Linux and Windows; macOS only for a release).
3. Do not merge yourself unless the maintainer asks. Never push to `main` directly.
4. After merge: set the plan's `status` to `done` and note anything left over as a new plan or issue.

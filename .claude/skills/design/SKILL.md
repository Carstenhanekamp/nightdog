---
name: design
description: Use before writing code for any new feature or larger change in Nightdog. Writes a short plan in .nightdog/plans/ and waits for approval.
---

# Design

1. Check `.nightdog/plans/` for an existing plan for this feature. If there is one, continue from it.
2. Otherwise write `.nightdog/plans/NNNN-<topic>.md` with: goal, steps, files and packages involved, data model changes, MCP tool (name with `nightdog_` prefix, answer shape), the canvas board it must match, done criteria, out of scope.
3. Check the plan against AGENTS.md section 1. Anything for website, payments, accounts or cloud goes to `nightdog-cloud`, not in the plan.
4. Record real decisions (a choice between options, with the reason) in `.nightdog/memory/`.
5. Ask the maintainer to approve the plan. Write no code before approval.

---
status: accepted
date: 2026-12-26
---

# 0112 A documentation finding needs evidence, not only a missing path

**Decision.** Rigora reports a path in the documentation only when something shows it should be in this project: Git knows it was deleted, it is a link, or it stands in a folder list of which at least two thirds exists. A path that is only missing is not reported (plan 0074).

**Why.** Documentation names many things that are not in the project: examples, the reader's own files, planned work. In this repo 129 paths and commands in the docs do not exist, and none of them is an error. With evidence the same version gives 0 findings, and the version before the corrections of 2026-12-26 gives exactly the 2 real ones. A list with that much noise is ignored, and then the real ones are missed too.

**Alternatives.** Report everything and let the user ignore: 129 clicks in this repo. A list of known example names: never complete, and different per project. Ask an AI: Rigora starts none (decision 0108).

**Consequence.** A path that never existed and stands in a normal sentence is missed. Quiet is chosen over complete.

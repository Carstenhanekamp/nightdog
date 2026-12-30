---
status: approved
step: test
branch: claude/shorter-ci
---

# Plan 0092: Shorter CI

## Goal

A pull request is checked faster, without losing the checks that found something.

## What the runs say

All 402 finished runs of `ci` from 12 to 30 December 2026, 64 failed:

- 34 only because GitHub had no macOS machine.
- 30 on the tests, mostly on Windows. 13 of those 33 jobs hit a time limit that was later made wider. On macOS nothing else was ever found.
- 0 on the guard, the typecheck or the build of the app.

## What changes

| Moment | Before | After |
|---|---|---|
| Pull request | tests and the app, Linux and Windows | tests on Linux and Windows; the app only when Rust or the build changes, otherwise only the bundles, on Linux |
| Main | the same on three systems | the same as a pull request, on Linux |
| Release | tests on Linux | tests on three systems |
| `git push` | nothing | guard, typecheck, tests, and Gitleaks when it is installed |

The names of the checks stay, so the rules of `main` do not change.

## Out of scope

Waiting when GitHub hands out no machines: the checks stay required.

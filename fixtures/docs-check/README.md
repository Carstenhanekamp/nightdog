# Docs check

[![Build](https://ci.example/badge.svg)](https://ci.example) Read [the setup](docs/setup.md), the [guides](docs/guides/) or the
[setup without extension](docs/setup). Wrong: [the old setup](docs/install.md).

Start with `pnpm dev`, test with `pnpm test:unit`. Wrong: run `pnpm seed` first.

Tools that are installed are fine: `pnpm playwright test`, `pnpm tsc`, `pnpm install`, `npx skills add x`.

The [first step](#first-step) and [its FAQ](docs/setup.md#questions--answers) exist. Wrong: [second step](docs/setup.md#second-step).

## First step

Orders come from `lib/orders.ts`. They used to come from `lib/cart.ts`, which was removed.

A link in code is an example: `[x](nowhere.md)`.

<!-- [hidden](nowhere.md) -->

Someone said so.[^1]

[^1]: A footnote is no link.

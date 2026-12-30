// Collects the licence texts of the software that ships in the app: npm packages, Rust crates and Node itself. The app carries
// them as licenses.txt (Settings › About). Too much is fine, too little is not: it takes everything that can end up in a build.

import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const root = join(import.meta.dirname, "..");
const LICENCE = /^(licen[cs]e|copying|copyright|notice|unlicense)/i;

const textsIn = (dir) =>
  readdirSync(dir, { withFileTypes: true })
    .filter((f) => f.isFile() && LICENCE.test(f.name))
    .map((f) => readFileSync(join(dir, f.name), "utf8").replace(/\r\n/g, "\n").trim());

// One text with all packages that have it: most Apache texts are the same.
export function format(items) {
  const byText = new Map();
  for (const { name, license, home, texts } of items)
    for (const text of texts.length ? texts : [`No licence text in the package. It says: ${license}. ${home ?? ""}`.trim()]) byText.set(text, [...(byText.get(text) ?? []), name]);
  const parts = [...byText].map(([text, names]) => `${[...new Set(names)].sort().join("\n")}\n\n${text}`).sort();
  return ["Nightdog is AGPL-3.0-only. It contains the software below, each under its own licence.", ...parts].join(`\n\n${"=".repeat(80)}\n\n`) + "\n";
}

const run = (command, args, cwd, shell = false) => JSON.parse(execFileSync(command, args, { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, shell }));

export function collect(triple) {
  // pnpm is a .cmd on Windows, which needs a shell.
  const npm = Object.values(run("pnpm", ["licenses", "list", "--prod", "--json"], root, process.platform === "win32")).flat();
  const crates = run("cargo", ["metadata", "--format-version", "1", "--locked", "--filter-platform", triple], join(root, "src-tauri")).packages.filter((p) => p.source);
  // Only needed to build, but part of what ships: esbuild as a program, Tailwind's base styles.
  const require = createRequire(import.meta.url);
  const built = ["esbuild", "tailwindcss"].map((name) => ({ name, dir: dirname(require.resolve(`${name}/package.json`)) }));
  // Next to node.exe on Windows, one folder up elsewhere.
  const node = [dirname(process.execPath), dirname(dirname(process.execPath))].map(textsIn).find((t) => t.length);
  if (!node && process.env.CI) throw new Error("No licence next to the Node that goes into the app");
  return [
    { name: `Node.js ${process.versions.node}`, license: "MIT", home: "https://github.com/nodejs/node/blob/main/LICENSE", texts: node ?? [] },
    ...built.map(({ name, dir }) => ({ name: `${name} (npm)`, license: "MIT", texts: textsIn(dir) })),
    ...npm.map((p) => ({ name: `${p.name} ${p.versions.join(", ")} (npm)`, license: p.license, home: p.homepage, texts: [...new Set(p.paths.flatMap(textsIn))] })),
    ...crates.map((p) => ({ name: `${p.name} ${p.version} (Rust)`, license: p.license, home: p.repository, texts: textsIn(dirname(p.manifest_path)) })),
  ];
}

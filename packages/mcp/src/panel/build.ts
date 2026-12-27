import { build } from "esbuild";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

// The panel as one page without outside addresses (plan 0077). The app's build runs this once and puts the page in the sidecar.
let page: Promise<string> | undefined;
export const buildPanel = (): Promise<string> => (page ??= make());

async function make(): Promise<string> {
  const here = import.meta.dirname;
  const [html, css, js] = await Promise.all([
    readFile(join(here, "panel.html"), "utf8"),
    build({ entryPoints: [join(here, "styles.css")], bundle: true, minify: true, target: "safari16", write: false }),
    build({ entryPoints: [join(here, "view.ts")], bundle: true, minify: true, format: "esm", target: "safari16", write: false }),
  ]);
  // Functions: "$&" in the code is text, not a pattern.
  return html.replace("/* styles */", () => css.outputFiles[0].text.trim()).replace("/* view */", () => js.outputFiles[0].text.trim().replace(/<\/script|<!--/gi, (m) => m.replace("<", "\\x3c")));
}

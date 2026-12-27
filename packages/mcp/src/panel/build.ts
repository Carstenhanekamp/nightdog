import { readFile } from "node:fs/promises";
import { join } from "node:path";

// The panel as one page without outside addresses (plan 0077). The app's build runs this once and puts the page in the sidecar.
// PAGE_ID is part of the page's address: Claude keeps a page by its address, also after an update of Nightdog.
// Here every start builds the page anew; in the sidecar it is a hash of the page.
export const PAGE_ID = Date.now().toString(36);
let page: Promise<string> | undefined;
export const buildPanel = (): Promise<string> => (page ??= make());

async function make(): Promise<string> {
  const { build } = await import("esbuild"); // not needed by who only imports the server
  const here = import.meta.dirname;
  const [html, css, js] = await Promise.all([
    readFile(join(here, "panel.html"), "utf8"),
    build({ entryPoints: [join(here, "styles.css")], bundle: true, minify: true, target: "safari16", write: false }),
    build({ entryPoints: [join(here, "view.ts")], bundle: true, minify: true, format: "esm", target: "safari16", write: false }),
  ]);
  // Functions: "$&" in the code is text, not a pattern.
  return html.replace("/* styles */", () => css.outputFiles[0].text.trim()).replace("/* view */", () => js.outputFiles[0].text.trim().replace(/<\/script|<!--/gi, (m) => m.replace("<", "\\x3c")));
}

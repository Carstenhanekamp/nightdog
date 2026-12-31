import { readFileSync } from "node:fs";

// The build of the app replaces this file by the text itself: the sidecar has no source files next to it.
export const pluginSource = (): string => readFileSync(new URL("../nightdog.php", import.meta.url), "utf8");

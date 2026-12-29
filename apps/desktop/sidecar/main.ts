import { createInterface } from "node:readline";
import { leaveAppImage, shellPath } from "@nightdog/adapters";
import { startMcpServer } from "@nightdog/mcp";
import pkg from "../package.json" with { type: "json" };
import { runGuard } from "./devserver.ts";
import { handleLine } from "./rpc.ts";

leaveAppImage(process.env); // before anything is started

// `nightdog mcp` starts the MCP server; without arguments it is the app's sidecar.
if (process.argv[2] === "mcp") {
  startMcpServer(process.argv[3], pkg.version);
} else if (process.argv[2] === "devguard") {
  runGuard(Number(process.argv[3]), process.argv[4], process.argv[5]); // plan 0018: a dev server started from the app
} else {
  void shellPath(); // ahead of the first click that needs it
  const write = (msg: string) => process.stdout.write(msg + "\n");
  const notify = (method: string, params: unknown) => write(JSON.stringify({ jsonrpc: "2.0", method, params }));
  createInterface({ input: process.stdin })
    .on("line", async (line) => {
      const out = await handleLine(line, notify);
      if (out) write(out);
    })
    // The watcher keeps the process alive; stop when the app closes our stdin.
    .on("close", () => process.exit(0));
}

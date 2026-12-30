import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { connectClient, nightdogCommand, readMcpOverview, serverName, serviceStates } from "./clients.ts";
import { readHosts } from "./hosting.ts";

// GitHub that never answers: the list of AI tools must not wait for it.
const gh = vi.hoisted(() => vi.fn(() => new Promise<string>(() => {})));
vi.mock("@nightdog/adapters", async (original) => ({ ...(await original<object>()), ghRun: gh }));

const state = (s: ReturnType<typeof serviceStates>) => Object.fromEntries(s.map((x) => [x.id, x.reason ? `${x.state}: ${x.reason}` : x.state]));

it("shows GitHub and only the hosts the project uses", () => {
  expect(state(serviceStates("ok", []))).toEqual({ github: "ok", none: "off" });
  expect(state(serviceStates("missing", [{ kind: "production", target: "vercel" }, { kind: "preview", target: "vercel" }]))).toEqual({ github: "error: gh not found", vercel: "ok" });
  expect(state(serviceStates("login", [{ kind: "staging", target: "homeserver" }]))).toEqual({ github: "error: not signed in to gh", homeserver: "error: no address set" });
  expect(state(serviceStates("ok", [{ kind: "staging", target: "homeserver", url: "https://staging.example.test" }, { kind: "production", target: "amplify" }]))).toEqual({ github: "ok", homeserver: "ok", amplify: "ok" });
  expect(serviceStates("ok", [{ kind: "production", target: "amplify" }])[1].name).toBe("AWS Amplify");
  expect(state(serviceStates("ok", new Error("x")))).toEqual({ github: "ok", none: "error: .nightdog/config.json cannot be read" });
});

it("reads the hosts from the project's config and files", async () => {
  const root = mkdtempSync(join(tmpdir(), "nightdog-services-"));
  writeFileSync(join(root, "vercel.json"), "{}");
  expect(state(serviceStates("ok", await readHosts(root)))).toEqual({ github: "ok", vercel: "ok" });
  mkdirSync(join(root, ".nightdog"));
  writeFileSync(join(root, ".nightdog", "config.json"), "{ broken");
  expect(state(serviceStates("ok", await readHosts(root).catch((e: Error) => e)))).toEqual({ github: "ok", none: "error: .nightdog/config.json cannot be read" });
});

afterEach(() => vi.unstubAllEnvs());
it("connects the development version next to the installed one", async () => {
  const home = mkdtempSync(join(tmpdir(), "nightdog-home-"));
  vi.stubEnv("HOME", home);
  vi.stubEnv("USERPROFILE", home);
  mkdirSync(join(home, ".cursor"));
  const file = join(home, ".cursor", "mcp.json");
  const installed = { command: "/Applications/Nightdog.app/Contents/MacOS/nightdog", args: ["mcp", "${workspaceFolder}"] };
  writeFileSync(file, JSON.stringify({ mcpServers: { nightdog: installed } }));
  vi.stubEnv("NIGHTDOG_DEV_SOURCE", JSON.stringify(["/bin/node", "/repo/main.ts"])); // what build-sidecar.mjs --dev fills in
  expect([serverName(), nightdogCommand()]).toEqual(["nightdog-dev", ["/bin/node", "/repo/main.ts"]]);
  await connectClient("cursor", home);
  expect(JSON.parse(readFileSync(file, "utf8")).mcpServers).toEqual({ nightdog: installed, "nightdog-dev": { command: "/bin/node", args: ["/repo/main.ts", "mcp", "${workspaceFolder}"] } });
});

it("answers with the AI tools without asking GitHub", async () => {
  const home = mkdtempSync(join(tmpdir(), "nightdog-home-"));
  for (const [key, value] of Object.entries({ HOME: home, USERPROFILE: home, PATH: "" })) vi.stubEnv(key, value);
  expect((await readMcpOverview(home)).clients.length).toBeGreaterThan(0);
  expect(gh).not.toHaveBeenCalled();
}, 30_000);

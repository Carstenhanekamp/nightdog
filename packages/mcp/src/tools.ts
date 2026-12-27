import { readConfig, updateConfig } from "@nightdog/core";

export type Profile = "design" | "build" | "ship";
export const PROFILES: Profile[] = ["design", "build", "ship"];
export const ADVISED_MAX = 15; // project document 7.4: 10 to 15 broad tools

export interface ToolMeta {
  name: string;
  module: string; // the screen it belongs to
  answer: string; // what the answer looks like, for the tools table
  profiles: Profile[]; // on by default in these profiles
}

// Every tool the server knows, with its defaults. A new tool is added here and registered in index.ts.
export const TOOLS: ToolMeta[] = [
  { name: "nightdog_project_info", module: "Project", answer: "summary · 5 lines", profiles: ["design", "build", "ship"] },
  { name: "nightdog_get_structure", module: "Structure", answer: "summary · 50 at a time", profiles: ["design", "build"] },
  { name: "nightdog_list_components", module: "Components", answer: "paged · 50 at a time", profiles: ["design", "build"] },
  { name: "nightdog_list_issues", module: "Issues", answer: "summary · 50 at a time", profiles: ["design", "build", "ship"] },
  { name: "nightdog_git", module: "Git", answer: "summary · 10 branches", profiles: ["build", "ship"] },
  { name: "nightdog_read_memory", module: "Memory", answer: "titles, details on request", profiles: ["design", "build", "ship"] },
  { name: "nightdog_log_decision", module: "Memory", answer: "confirmation", profiles: ["design", "build"] },
  { name: "nightdog_list_security_issues", module: "Security", answer: "counts, then one line per finding", profiles: ["build", "ship"] },
  { name: "nightdog_report_security_findings", module: "Security", answer: "confirmation", profiles: ["build"] },
  { name: "nightdog_get_db_schema", module: "Database", answer: "one line per table", profiles: ["design", "build"] },
  { name: "nightdog_hosting", module: "Hosting", answer: "one line per environment", profiles: ["ship"] },
  { name: "nightdog_workflow", module: "Workflows", answer: "one line per feature", profiles: ["design", "build", "ship"] },
  { name: "nightdog_task", module: "Tasks", answer: "one line per task", profiles: ["design", "build", "ship"] },
  { name: "nightdog_check", module: "Tasks", answer: "ready or not, then one line per check", profiles: ["build", "ship"] },
  { name: "nightdog_check_domains", module: "Domains", answer: "one line per domain", profiles: ["ship"] },
  { name: "nightdog_blog", module: "Content", answer: "one line per post", profiles: ["design"] },
  { name: "nightdog_blog_draft", module: "Content", answer: "one line: what changed", profiles: [] }, // writes: off until the user switches it on
  { name: "nightdog_content", module: "Content", answer: "one line per collection · 50 records at a time", profiles: ["design"] },
  { name: "nightdog_content_draft", module: "Content", answer: "one line: what changed", profiles: [] }, // writes: off until the user switches it on
  { name: "nightdog_findability", module: "Findability", answer: "summary, then one line per problem", profiles: ["build", "ship"] },
  { name: "nightdog_visitors", module: "Visitors", answer: "summary · top 5", profiles: ["design", "ship"] },
  { name: "nightdog_packages", module: "Packages", answer: "one line per recipe", profiles: ["design", "build"] },
];

export interface McpConfig {
  profile: Profile;
  overrides: Partial<Record<Profile, Record<string, boolean>>>; // switches that differ from the profile's defaults
}

export async function readMcpConfig(root: string): Promise<McpConfig> {
  const all: Record<string, unknown> = await readConfig(root).catch(() => ({}));
  return mcpConfigOf(all.mcp);
}
const mcpConfigOf = (value: unknown): McpConfig => {
  const mcp = (value ?? {}) as Partial<McpConfig>; // for reading, defaults will do
  const profile = PROFILES.includes(mcp.profile as Profile) ? (mcp.profile as Profile) : "build";
  const overrides = mcp.overrides && typeof mcp.overrides === "object" ? mcp.overrides : {};
  return { profile, overrides };
}

// Only the mcp key changes; other settings in config.json stay as they are.
export const updateMcpConfig = (root: string, change: (config: McpConfig) => McpConfig): Promise<McpConfig> => updateConfig(root, "mcp", (value) => change(mcpConfigOf(value)));
// The app's default profile (plan 0035), written on a Verbinden click and only into a project without a profile of its own.
export const setDefaultProfile = (root: string, profile: Profile) =>
  updateConfig(root, "mcp", (value) => ((value as { profile?: unknown } | undefined)?.profile !== undefined ? value : { ...(value as object), profile }));
export const writeMcpConfig = (root: string, config: McpConfig) => updateMcpConfig(root, () => config);

export function isActive(config: McpConfig, tool: ToolMeta, profile = config.profile): boolean {
  return config.overrides[profile]?.[tool.name] ?? tool.profiles.includes(profile);
}

// NIGHTDOG_PROFILE wins over the project's choice, so one client can run another phase.
export function activeTools(config: McpConfig, env = process.env.NIGHTDOG_PROFILE): Set<string> {
  const profile = PROFILES.includes(env as Profile) ? (env as Profile) : config.profile;
  return new Set(TOOLS.filter((t) => isActive(config, t, profile)).map((t) => t.name));
}

// A switch that matches the profile's default is removed, so the file only holds real choices.
export function setTool(config: McpConfig, name: string, on: boolean): McpConfig {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) throw new Error(`Unknown tool: ${name}`);
  const mine = { ...config.overrides[config.profile] };
  if (tool.profiles.includes(config.profile) === on) delete mine[name];
  else mine[name] = on;
  return { ...config, overrides: { ...config.overrides, [config.profile]: mine } };
}

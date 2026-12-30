import { readConfig, updateConfig } from "@nightdog/core";

export interface ToolMeta {
  name: string;
  module: string; // the screen it belongs to
  answer: string; // what the answer looks like, for the tools table
  off?: true; // off until the user switches it on
}

// Every tool the server knows, with its defaults. A new tool is added here and registered in index.ts.
export const TOOLS: ToolMeta[] = [
  { name: "nightdog_project_info", module: "Project", answer: "summary · 5 lines" },
  { name: "nightdog_get_structure", module: "Structure", answer: "summary · 50 at a time" },
  { name: "nightdog_list_components", module: "Components", answer: "paged · 50 at a time" },
  { name: "nightdog_list_issues", module: "Issues", answer: "summary · 50 at a time" },
  { name: "nightdog_git", module: "Git", answer: "summary · 10 branches" },
  { name: "nightdog_read_memory", module: "Memory", answer: "titles, details on request" },
  { name: "nightdog_log_decision", module: "Memory", answer: "confirmation" },
  { name: "nightdog_list_security_issues", module: "Security", answer: "counts, then one line per finding" },
  { name: "nightdog_report_security_findings", module: "Security", answer: "confirmation" },
  { name: "nightdog_get_db_schema", module: "Database", answer: "one line per table" },
  { name: "nightdog_hosting", module: "Hosting", answer: "one line per environment" },
  { name: "nightdog_workflow", module: "Workflows", answer: "one line per feature" },
  { name: "nightdog_task", module: "Tasks", answer: "one line per task" },
  { name: "nightdog_check", module: "Tasks", answer: "ready or not, then one line per check" },
  { name: "nightdog_check_domains", module: "Domains", answer: "one line per domain" },
  { name: "nightdog_blog", module: "Content", answer: "one line per post" },
  { name: "nightdog_blog_draft", module: "Content", answer: "one line: what changed", off: true }, // writes: off until the user switches it on
  { name: "nightdog_content", module: "Content", answer: "one line per collection · 50 records at a time" },
  { name: "nightdog_content_draft", module: "Content", answer: "one line: what changed", off: true }, // writes: off until the user switches it on
  { name: "nightdog_findability", module: "Findability", answer: "summary, then one line per problem" },
  { name: "nightdog_visitors", module: "Visitors", answer: "summary · top 5" },
  { name: "nightdog_packages", module: "Packages", answer: "one line per recipe" },
];

export interface McpConfig {
  tools: Record<string, boolean>; // switches that differ from the default
}

const onByDefault = (tool: ToolMeta) => !tool.off;

export async function readMcpConfig(root: string): Promise<McpConfig> {
  const all: Record<string, unknown> = await readConfig(root).catch(() => ({}));
  return mcpConfigOf(all.mcp);
}
// Up to 0.1.0 the switches stood per profile: those of the chosen profile stay, so a tool that was turned off stays off (decision 0133).
const mcpConfigOf = (value: unknown): McpConfig => {
  const mcp = (value ?? {}) as { tools?: unknown; profile?: string; overrides?: Record<string, unknown> }; // for reading, defaults will do
  const profile = ["design", "build", "ship"].includes(mcp.profile ?? "") ? mcp.profile! : "build";
  const found = Object.entries((mcp.tools ?? mcp.overrides?.[profile] ?? {}) as Record<string, unknown>);
  const differs = ([name, on]: [string, unknown]) => typeof on === "boolean" && TOOLS.some((t) => t.name === name && onByDefault(t) !== on);
  return { tools: Object.fromEntries(found.filter(differs)) as Record<string, boolean> };
};

// Only the mcp key changes; other settings in config.json stay as they are.
export const updateMcpConfig = (root: string, change: (config: McpConfig) => McpConfig): Promise<McpConfig> => updateConfig(root, "mcp", (value) => change(mcpConfigOf(value)));

export const isActive = (config: McpConfig, tool: ToolMeta): boolean => config.tools[tool.name] ?? onByDefault(tool);

export const activeTools = (config: McpConfig): Set<string> => new Set(TOOLS.filter((t) => isActive(config, t)).map((t) => t.name));

// A switch that matches the default is removed, so the file only holds real choices.
export function setTool(config: McpConfig, name: string, on: boolean): McpConfig {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) throw new Error(`Unknown tool: ${name}`);
  const { [name]: _, ...rest } = config.tools;
  return { tools: onByDefault(tool) === on ? rest : { ...rest, [name]: on } };
}

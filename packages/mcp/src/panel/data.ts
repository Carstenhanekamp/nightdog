import type { Issue, TaskCheck, TaskProblem } from "@nightdog/protocol";
import type { Explained } from "../issueText.ts";

export const KEY_MAX = 600; // characters of an issue key: a deep path fits, and eight of them fit in one message

// What the server sends to the panel in the chat (plan 0077). Everything here is text to show, already cut to a length and without secrets.
export interface PanelLine { n: number; text: string; bad?: boolean; mark?: [number, number] }
export interface PanelIssue {
  key: string;
  title: string;
  severity: Issue["severity"];
  place: string;
  text: Explained;
  lines?: PanelLine[];
  hidden?: boolean; // the line may hold a key or password
  block?: { why: "you" | "only" | "package" | "task" | "name"; task?: string }; // name: its key cannot go to the chat
}
export interface PanelRow { key: string; title: string; severity: Issue["severity"]; text: Explained; state?: TaskProblem["state"]; diff?: string[] }
export interface PanelCheck { label: string; state: "ran" | "part" | "failed" | "never"; note?: string; missing?: boolean }
export interface PanelTask {
  id: string;
  state: "queue" | "run" | "plan" | "check" | "draft" | "pr" | "done" | "failed" | "stopped";
  steps: number;
  done: number;
  created: number;
  updated: number;
  rows: PanelRow[];
  note?: string;
  pr?: string;
  checks?: TaskCheck[]; // only when Nightdog looked at the work
  checking?: boolean;
  deploy?: string[];
  fresh?: number; // commits after that check
  merged?: boolean;
  own?: boolean; // started by the app, which stops it too
}
// The Code tab of Claude gives a call from the panel only the text of the answer, so the data stands there too.
export function panelOf(r: { isError?: boolean; structuredContent?: unknown; content?: unknown }): IssuePanel | undefined {
  if (r.isError) return undefined;
  const own = (d: unknown) => (Array.isArray((d as IssuePanel | undefined)?.issues) ? (d as IssuePanel) : undefined);
  try {
    return own(r.structuredContent) ?? own(JSON.parse((r.content as { text: string }[])[0].text));
  } catch {
    return undefined;
  }
}
export interface IssuePanel {
  path: string;
  at: number; // ms, when Nightdog began to read
  list: boolean; // whether issues and checks were read this time
  folder?: string; // set when this folder is no project
  issues: PanelIssue[];
  total: number;
  checks: PanelCheck[];
  task?: PanelTask;
  scanning?: boolean;
}

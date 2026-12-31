// Version of the Nightdog API described by this package.
export const version = "0.0.0";

export type Framework = "nextjs" | "unknown";

// A local project folder, as returned by the sidecar's `project.open`.
export interface Project {
  name: string;
  path: string;
  framework: Framework;
  payload: boolean;
  fileCount: number;
}

// GitHub in *Add project* (plan 0086). ok: GitHub still accepts the sign-in. plain: gh keeps the token in a file, as the computer has no keychain.
export interface GitHubAccount {
  login: string;
  active: boolean; // the one gh itself uses in a terminal
  ok: boolean;
  plain?: boolean;
}

// old: gh is installed but knows only one account; the user updates it. ready without accounts: nobody is signed in.
export type GitHubStatus = { state: "missing" } | { state: "old"; version: string } | { state: "offline" } | { state: "ready"; accounts: GitHubAccount[] };

export type SignInStep = { state: "installing" } | { state: "code"; code: string; url: string; copied: boolean };
export type SignInResult = { state: "done"; login?: string } | { state: "expired" } | { state: "cancelled" } | { state: "failed"; message: string };

export interface Repo {
  owner: string;
  name: string;
  private: boolean;
  language?: string;
  pushedAt?: number;
  account: string; // the account that reads it
  rights: number; // 0 read, 1 write, 2 admin: the account with the most is used
  path?: string; // where it already is on this computer
}

// One page of the repositories of every account that is signed in. failed: accounts whose list could not be read.
export interface RepoPage {
  repos: Repo[];
  more: boolean;
  failed: string[];
}

// Why a clone did not work decides the button: sign in to GitHub, another account, or a command in the user's own terminal.
export type CloneResult =
  | { state: "done"; path: string }
  | { state: "cancelled" }
  | { state: "signin" }
  | { state: "account"; accounts: string[] }
  | { state: "host"; command?: string }
  | { state: "failed"; message: string };

// A Next.js app in a subfolder of the folder that was opened (plan 0054). folder: relative to that folder.
export interface AppFolder {
  path: string;
  folder: string;
  name: string;
  payload: boolean;
}

// Project index (plan 0002). Paths are relative to the project and use `/`.
export interface Component {
  name: string;
  file: string;
  exported: boolean;
  props: string[];
  propTypes: string[]; // "variant?: 'primary' | 'link'", or just the name when the type is not in the file
  variants: string[]; // literal values of a `variant` prop
  shape: string; // intrinsic JSX tags in source order, "button>span"
  root?: string; // outermost intrinsic tag
  text?: string; // first literal text in the JSX
  async?: boolean; // an async (server) component: never previewed
  rootClass?: string; // literal className of the outermost element, to wrap previews in a page's classes
}

export interface Route {
  path: string;
  kind: "page" | "layout" | "api";
  file: string;
  methods?: string[];
}

export interface Field {
  name: string;
  type: string;
  label?: string; // Payload's label for the field, as a string in the collection file
  relationTo?: string[]; // relationship, upload, or a Prisma model
  options?: string[]; // select, radio, or a Prisma enum
  required?: boolean;
  unique?: boolean;
  list?: boolean; // hasMany, or a Prisma list
  readOnly?: boolean; // Payload admin.readOnly
  hidden?: boolean; // Payload hidden or admin.hidden
  fields?: Field[]; // a Payload group, array or named tab: its own fields
  filled?: boolean; // Payload may leave it empty: it fills it (defaultValue, hooks) or skips it (admin.condition)
  min?: number; // number
  max?: number;
  minLength?: number; // text, textarea
  maxLength?: number;
  minRows?: number; // array, blocks, or a relationship/upload with hasMany
  maxRows?: number;
  blocks?: BlockType[]; // a blocks field: the block types the index could read (plan 0061)
  blockRefs?: string[]; // block constants imported from another file, until the index finds them
}

// One block type of a Payload blocks field: a row's blockType is its slug.
export interface BlockType {
  slug: string;
  label?: string; // labels.singular, else label
  fields?: Field[];
}

export interface Collection {
  slug: string;
  file: string;
  fields: Field[];
  global?: boolean; // a Payload global (GlobalConfig), not a collection
  auth?: boolean; // a Payload auth collection (users and the like)
  drafts?: boolean; // versions.drafts is on: a save can be a draft (plan 0059)
}

export interface IndexedFile {
  path: string;
  imports: string[]; // import specifiers, also of re-exports (`export { X } from "./X"`, `export * from "./X"`)
  exports: string[];
  components: Component[];
  collections: Collection[];
  fetches: string[]; // "/api/..." URLs passed to fetch; a template part is the segment `*` (`/api/products/*`)
  collectionRefs: string[]; // `collection: "slug"` and `findGlobal({ slug })` (Payload local API)
  client: boolean; // starts with "use client"
  named: Record<string, string[]>; // per import specifier the names it takes: "default", "*" for a namespace or `export *`
  byExport: Record<string, ExportData>; // per exported function, when it has data or uses imports
  uses: Record<string, PreviewProps>; // per JSX tag name, the first use with only literal props (plan 0018)
  blockTypes?: Record<string, BlockType>; // `const Hero: Block = { … }` per variable name (plan 0061)
  // Plan 0067 (data paths). Optional so files from older callers still type; parseFile always fills the first three.
  where?: Record<string, number>; // first line of `import:<spec>`, `fetch:<METHOD> <url>` and `collection:<slug>`, also per export as `<export> fetch:…`
  requests?: FetchCall[]; // fetch calls whose URL could be read
  gaps?: { kind: "fetch-url"; line: number; detail: string }[]; // fetch calls whose URL could not be read
  server?: boolean; // starts with "use server": every export is a server action
  actions?: string[]; // exported functions with an inline "use server"
  secrets?: [name: string, line: number][]; // public environment variables whose name says they are secret (plan 0084)
  reexports?: { from: string; name: string; as: string }[]; // `export { name as as } from "from"`; name and as "*" for `export *`
}

export interface FetchCall {
  url: string; // as written, a template part as the segment `*`; `${origin}/api/x` is `/api/x`
  method: string; // from `{ method: "POST" }`, else GET
  line: number;
}

// What one exported function reaches, following the declarations of its own file.
export interface ExportData {
  fetches: string[];
  collectionRefs: string[];
  requests?: string[]; // `<METHOD> <url>` of its fetch calls, also outside /api
  gaps?: number[]; // lines of its fetch calls whose URL could not be read
  imports?: Record<string, string[]>; // per import specifier the imported names it uses
}

// Data paths (plan 0067): how data reaches a page, hop by hop.
export interface PathHop {
  kind: "layout" | "import" | "helper" | "fetch" | "action" | "collection";
  to: string; // the file a layout, import, helper or action hop arrives at; the API route path of a fetch; the collection slug
  name: string; // component, function or layout name; API route path or `Payload REST: <slug>`; collection slug
  file: string; // where the hop is written (a layout hop: the layout file)
  line: number;
  side: "server" | "client"; // where the code the hop arrives at runs
  method?: string; // fetch hops
  crosses?: true; // a fetch or action hop made from the browser to the server
  inBrowser?: true; // a client-side hop into Payload: runs in the browser, not a crossing
}

export interface DataPath {
  route: string; // page (or API route) path the path starts at
  target: string; // collection slug or API route path
  hops: PathHop[];
}

// What the index sees on a page's files but cannot follow.
export interface PathGap {
  kind: "fetch-url" | "deep-helper" | "deep-component";
  file: string;
  line: number;
  detail: string; // the URL as read, the helper or the component
}

// An edge between two nodes of the Structure graph, folded over hidden hops.
export interface PathEdge {
  from: string;
  to: string;
  crosses: boolean;
}

// The map of a whole app (plan 0067, part B): pages grouped into sections by their first static URL segment.
// Edges use the node keys `sec:<label>`, `api:<path>` and `col:<slug>`.
export interface MapSection {
  key: string; // `sec:<label>`
  label: string; // `/products`; the home page and pages without a static segment: `/`
  pages: string[]; // route paths
  // This section's own lines: section → API route (the first a page fetches), section → collection (reached without
  // an API route), and API route → API route and API route → collection for the handlers its pages call, within each
  // page's 8 hops. Merged over its pages; crosses when any crosses.
  edges: PathEdge[];
  // Every API route and collection at the end of those lines, sorted; without the key prefix.
  reaches: { apis: string[]; collections: string[] };
}

export interface StructureMap {
  sections: MapSection[];
  apis: string[];
  collections: string[];
  // Every section's edges (crosses when any crosses), plus the free lines.
  edges: PathEdge[];
  // Free lines, owned by no section: one group per handler no page calls, `from` its API route. Lighting walks each
  // group on its own, as it walks each section.
  free: { from: string; edges: PathEdge[] }[];
}

// Structure of a project (plan 0003). Components are referred to by `${file}#${name}`.
export interface StructureRoute extends Route {
  client: boolean;
  layouts: string[]; // layout files that wrap a page, outermost first
  components: string[]; // components imported directly by the page and its layouts
  apis: string[]; // API route paths fetched by the page, its layouts and their components
  collections: string[]; // collection slugs those reach, directly or through the API routes (for API routes: by the route file and its imports)
}

export interface StructureComponent extends Component {
  client: boolean;
  usedIn: string[]; // page route paths
  apis: string[];
  collections: string[];
}

export interface Structure {
  routes: StructureRoute[];
  components: StructureComponent[];
  collections: Collection[];
}

export interface IndexSummary {
  files: number;
  routes: number;
  pages?: number; // of the routes, pages and API routes (the rest are layouts)
  api?: number;
  components: number;
  collections: number;
  indexedAt: number; // ms since epoch
  changedAt?: number; // the newest change of a file in the index, ms since epoch; none without files
}

// Sent by the sidecar as `index.changed` and returned by `index.status`.
export type IndexStatus =
  | { state: "indexing" }
  | { state: "ready"; summary: IndexSummary }
  | { state: "error"; message: string };

export interface SimilarComponent {
  key: string; // file#name
  reason: "props" | "shape" | "name";
}

export interface ComponentInfo extends Component {
  screen: boolean; // default export of a page file
  usedIn: string[]; // page routes that reach it through any chain of imports
  similar: SimilarComponent[];
  duplicate: boolean; // looks like a component that is used more: probably a copy
  example: { props: PreviewProps; from: "usage" | "type" }; // props for the live preview (plan 0018)
}

// Live component preview (plan 0018). `children` is text; other values are literal props, or [] for an array prop.
export type PreviewProps = Record<string, string | number | boolean | never[]>;
// Why a component has no live preview: a screen or async component (never tried), a build or render failure.
// "pending": a render started and never reported back, so it may have frozen the app; it waits for a click next time.
export type PreviewStatus = { ok: true } | { ok: false; code: "screen" | "async" | "private" | "build" | "render" | "timeout" | "pending"; detail?: string };

export type Ci = "passed" | "failed" | "running";

// The latest failed CI run of a branch, cut to the lines around the error.
export interface CiLog {
  url: string;
  workflow: string;
  job?: string;
  lines: string[]; // empty when the run failed without a failed step (cancelled, timed out)
}
export type Who = "you" | "claude" | "other";

export interface GitCommit {
  hash: string;
  parents: string[];
  subject: string;
  body: string;
  author: string;
  who: Who;
  date: number; // ms
  lane: string; // branch it is drawn on
}

export interface PullRequest {
  number: number;
  title: string;
  url: string;
  draft: boolean;
  base: string;
  ci?: Ci;
  ready: boolean; // checks green and mergeable
}

// A merged pull request, for a branch whose commits were squashed: Git alone cannot see that it was merged.
export interface MergedPull {
  number: number;
  title: string;
  url: string;
  at: number; // ms
}

export interface GitBranch {
  name: string;
  head: string;
  subject: string;
  author: string;
  who: Who;
  date: number;
  current: boolean;
  ahead: number; // commits not on the default branch
  behind: number;
  remote?: "only" | "newer"; // the row shows origin's copy: no local branch, or the local one is behind it
  pr?: PullRequest;
  merged?: MergedPull; // its newest commit was merged through this pull request
  ci?: Ci;
  preview?: string; // address of its newest preview deployment (GitHub deployments)
}

export interface GitOverview {
  remote?: string; // "github.com/owner/repo"
  defaultBranch: string;
  protected?: boolean;
  branches: GitBranch[]; // default first, then staging, then most recent
  commits: GitCommit[]; // last 14 days, newest first
  before?: number; // commits in the same number of days before those, for Overzicht's change
  github: { state: "ok" } | { state: "off"; reason: string };
}

// The three places a change goes through (plan 0068): the user's folder, the default branch on GitHub, and the live site.
export interface GitPlaces {
  base: string; // the default branch
  folder: { branch?: string; head: string; behind: number };
  main?: { head: string; subject: string; date: number; pull?: number };
  production?: { sha: string; state: Deployment["state"]; at: number; url?: string; current: boolean }; // current: main's newest commit is live
}

// Before a switch to another branch (plan 0089): what comes along, what to know, or why it cannot be done.
export interface SwitchCheck {
  changed: string[]; // files that are not committed
  install?: string; // the command for a branch with other packages
  server?: "own" | "other"; // a running dev server: started by Nightdog, or by someone else
  task?: string; // the title of a task an AI tool works on
  blocked?: string;
}
export interface SwitchResult {
  install?: string;
  kept?: string; // why the newest commits of GitHub are not in the folder
}

// What Nightdog can check in a project, and whether it did (plan 0068). An empty list of issues says nothing without this.
export type CheckId = "code" | "osv" | "ci" | "gitleaks" | "semgrep" | "live" | "pages" | "domains" | "docs" | "review";
export interface CheckRow {
  id: CheckId;
  state: "ran" | "part" | "failed" | "never";
  issues: number; // open ones from this check
  at?: number; // ms
  note?: string; // why it failed, did not run or read only a part
  missing?: boolean; // the scanner is not installed
}

export interface GitFile {
  path: string;
  added: number; // -1 for binary files
  removed: number;
}

export type IssueArea = "structure" | "components" | "database" | "git" | "domains" | "security" | "findability" | "memory";

export interface Issue {
  key: string; // source + rule + place, stable across scans
  source: "index" | "git" | "domain" | "scanner" | "findability" | "memory" | "payload" | "access" | "docs"; // access: doors that stand open (plan 0084)
  severity: "error" | "warning";
  title: string;
  place: { file?: string; line?: number; branch?: string; url?: string };
  area: IssueArea; // the screen it belongs to
  at?: number; // ms, when known
  ignored?: boolean;
  reason?: string; // why it is ignored, when the user or Nightdog said so ("key replaced")
  ignoredAt?: number; // ms
  package?: { name: string; version: string; fix?: string }; // a known leak: the version it needs at least
  leaks?: Issue[]; // one package with its leaks (plan 0050), or one leaked key with the commits it is in (plan 0068), as one row; key is the row's own
  fix?: string; // what to change, in Nightdog's own words (plan 0063); goes into the prompt and the MCP answer
  detail?: string; // what the scanner or audit said about it
  records?: DnsRecord[]; // DNS records the user can add; Nightdog never does
}

// Plan 0051: something that runs now. id: the RPC method, or "scan:" and the scanner; page: where the user follows it.
export interface Activity {
  id: string;
  label: string;
  page: string;
  since: number; // ms
}

// Plan 0029: a task sent to Claude Code or Codex with "Naar Claude"; the client reports progress through nightdog_task.
// check: Nightdog runs the project's checks on the branch; draft: something is open, the user is next (plan 0048).
// plan: Claude wrote a plan and waits for the user (plan 0068).
export type ClaudeTaskState = "queue" | "run" | "plan" | "check" | "draft" | "pr" | "done" | "failed" | "stopped";
// What GitHub says about a task's pull request, for the merge window.
export interface PullState {
  number: number;
  url: string;
  base: string;
  state: "OPEN" | "MERGED" | "CLOSED";
  same: boolean; // its newest commit is the one Nightdog checked
  draft: boolean;
  conflict: boolean;
  unsure?: boolean; // GitHub is still working out whether it conflicts
  ci?: Ci; // none: this repository has no checks on GitHub
}
export interface TaskPlan {
  change: string[]; // what will change
  same: string[]; // what stays the same
  files: string[];
  you: string[]; // what the user must do
  choices: { question: string; options: string[] }[]; // at most three; the first option is Claude's advice
}
export interface TaskCheck {
  name: string; // the script, e.g. "typecheck", or "second review"
  ok: boolean;
  before?: boolean; // it failed before the task too, so it does not hold the PR back
  place?: string; // file:line
  why?: string; // the first error it gave, one line
}
// Whether the problem a task was sent for is still found on its branch. later: only visible after it is live, or not at all.
export interface TaskProblem {
  key: string; // Issue.key
  state: "gone" | "open" | "later";
  diff?: string[]; // only when gone and small: the lines before ("-…") and after ("+…"), without lines that may hold a secret
}
// An issue as it was when its task was opened: once solved it is no longer in the list, and the proof still names it (plan 0077).
export interface TaskIssue {
  key: string; // the row on Issues
  keys: string[]; // what it stands for: a package or a leaked key is one row with several findings
  title: string;
  severity: Issue["severity"];
  file?: string;
  line?: number;
}
export interface ClaudeTask {
  id: string; // "t" + base36, short enough to type
  title: string;
  prompt: string; // what the client gets from nightdog_task
  issues: string[]; // Issue.key of the issues it handles
  about?: TaskIssue[]; // the same issues, as they were when the task was opened
  state: ClaudeTaskState;
  own?: boolean; // Nightdog started this run, so Nightdog checks it and the client cannot change its branch
  client?: string; // the MCP client that reported, e.g. "claude-code"
  steps?: string[];
  done?: number; // steps finished
  branch?: string;
  pr?: string; // URL or "#17"
  note?: string; // why it failed, what is open, or the check that runs now
  checks?: TaskCheck[]; // what Nightdog ran itself
  checking?: number; // ms, since when nightdog_check looks at the work
  deploy?: string[]; // what a person must do before this goes live
  merged?: string; // the merge commit of its pull request (plan 0050)
  behind?: string; // the branch it was merged into, while the user's folder does not have that merge yet
  mergedAt?: number; // ms
  mergedBy?: string; // GitHub login
  commit?: string; // the commit Nightdog checked; only this one is merged (decision 0099)
  fresh?: number; // commits on the pull request that came after that check
  changed?: string[]; // what changed, in Claude's words
  problems?: TaskProblem[]; // Nightdog's own detection, run again on the branch, and after the merge on what was merged
  mainAt?: number; // ms, when that was done after the merge
  planFirst?: boolean; // write a plan and wait (decision 0103)
  plan?: TaskPlan;
  ask?: string; // a change the user asked for on the finished work; the next run goes on in the same pull request
  before?: string; // why the run before this one failed
  created: number; // ms
  updated: number; // ms
}

export type McpClientId = "claude" | "codex" | "cursor" | "opencode" | "freebuff";

export interface McpClient {
  id: McpClientId;
  name: string;
  state: "connected" | "off" | "missing"; // missing: the client is not installed
  lastCall?: number; // last tool call from this client, ms
  signedIn?: boolean; // Claude Code only: its own login, needed when Naar Claude starts it
}

export interface McpTool {
  name: string;
  module: string;
  answer: string;
  active: boolean;
}

// How to connect one AI tool by hand (plan 0093): each has its own place and its own shape for the same server.
export interface McpSetup {
  id: string;
  name: string;
  where: string; // the menu or file it goes in
  key: string; // the setting that holds the servers: mcpServers, context_servers, servers or mcp
  server: string; // our name in there: nightdog, or nightdog-dev for a development version
  text: string; // JSON to paste
  pinned?: boolean; // holds the folder of the open project, so it serves this project only
}

// Services on the MCP screen (plan 0046), what the MCP tools reach beyond the project's files: GitHub through gh, the hosts the
// project's environments use. Read apart from the overview: gh asks GitHub, which can take many seconds.
export interface McpService {
  id: "github" | HostTarget | "none"; // none: no host in use, or the config cannot be read
  name: string;
  state: "ok" | "off" | "error";
  reason?: string; // error only, a few words
}

export interface McpOverview {
  tools: McpTool[];
  clients: McpClient[];
  others: { name: string; lastCall: number }[]; // tools without a row of their own that called Nightdog this month
  setups: McpSetup[]; // for "Another AI tool"
}

export type MemoryKind = "agents" | "decision" | "plan" | "inbox" | "doc"; // doc: README, CLAUDE.md and docs/ (plan 0075)

export interface MemoryItem {
  id: string; // the path in the project ("AGENTS.md", ".nightdog/memory/0001-x.md"), or "inbox:<file>"
  kind: MemoryKind;
  title: string;
  path: string; // as shown: relative to the project, or ~ for the inbox
  load: "always" | "request";
  size: number; // bytes
  date: number; // last change, ms
  status?: string; // plans and decisions, from the frontmatter
  step?: string; // plans: design, build, check, test, ship
  branch?: string; // plans
  unfilled?: boolean; // a decision that still says [TO FILL IN]
}

export interface Memory {
  items: MemoryItem[];
  budget: number; // bytes that every AI session loads: AGENTS.md and the always items
  advised: number; // bytes
}

// Database (3.2): the data model from Payload and Prisma, read only.
// A row level security policy of a Supabase table, as the migrations leave it (plan 0072).
export interface Policy {
  name: string;
  command: "all" | "select" | "insert" | "update" | "delete";
  roles: string[]; // "public" is everyone
  restrictive?: boolean;
  using?: string; // the conditions as written, on one line
  check?: string;
  file: string; // the migration that made or last changed it
}

export interface DataTable {
  name: string;
  kind: "collection" | "global" | "model" | "table";
  source: "payload" | "prisma" | "supabase";
  file: string;
  fields: Field[];
  auth?: boolean; // a Payload auth collection: its rows are accounts, so no sample rows
  policies?: Policy[]; // Supabase only
  rls?: boolean; // Supabase only: row level security on or off; absent when a `do` block or an event trigger sets it, which Nightdog cannot read
  api?: Record<"anon" | "authenticated", Exclude<Policy["command"], "all">[]>; // Supabase only: what the grants let a visitor and a signed-in user do through the API, before the policies
}

export interface FieldChange {
  field: string;
  change: "only-here" | "only-there" | "type";
  access?: true; // `field` is a policy, or row level security itself; the same text here and there means only its condition differs
  here?: string; // type here
  there?: string; // type on the other branch
}

export interface DataModel {
  tables: DataTable[];
  compare?: {
    ref: string;
    changes: Record<string, FieldChange[]>; // by table name
    onlyHere: string[]; // tables
    onlyThere: DataTable[];
  };
}

// Domeinen (4.6): only checking, never changing DNS.
export type CheckState = "ok" | "warning" | "error" | "none"; // none: not applicable (no mail on the domain, a subdomain)

export interface DnsRecord {
  type: string;
  name: string; // relative to the registrable domain, "@" for the domain itself
  value: string;
}

export interface DomainCheck {
  name: string;
  apex: string; // the registrable domain
  dns: { state: CheckState; type?: "A" | "AAAA" | "CNAME"; values: string[]; target?: string; error?: string };
  ssl: { state: CheckState; expires?: number; issuer?: string; error?: string };
  registration: { state: CheckState; expires?: number; registrar?: string; error?: string };
  mail: { state: CheckState; spf?: boolean; dkim?: boolean; dmarc?: boolean; error?: string };
  provider?: { name: string; url?: string }; // where the DNS records live
  fixes: { title: string; record: DnsRecord }[];
  checkedAt: number;
}

export interface DomainsOverview {
  names: string[]; // from .nightdog/config.json, in order
  checks: DomainCheck[]; // last result per name, may be missing or older than names
  checkedAt?: number;
}

// Werkwijzen (4.3, 2.7): running features, their step and its checklist.
export type StepId = "design" | "build" | "check" | "test" | "ship";
export type CheckItemState = "ok" | "error" | "running" | "none"; // none: not run yet, or up to you

export interface CheckItem {
  id: string; // "script:lint", "ci", "plan", …
  label: string;
  state: CheckItemState;
  detail?: string; // file:line, a count, "door jou"
}

export interface Feature {
  plan: string; // .nightdog/plans/0012-x.md
  title: string;
  branch?: string;
  step: StepId;
  steps: { id: StepId; state: "done" | "current" | "todo"; note?: string }[];
  checks: CheckItem[]; // of the current step
}

export interface WorkflowOverview {
  features: Feature[];
  skills: { name: string; path: string; description: string; off?: true }[];
  agents: "synced" | "outdated" | "missing"; // the workflow block in AGENTS.md
  ci: { state: "synced" | "differs" | "missing" | "foreign"; path: string; yaml?: string }; // path: in the repository; foreign: not made by Nightdog; no yaml without check scripts
}

// Werkwijze bewerken (4.3): one step is one skill folder, parsed into fields.
export type FailRule = "fix" | "block" | "warn";
export interface WorkflowStep {
  folder: string; // .claude/skills/<folder>/SKILL.md, also the frontmatter name
  name: string; // the # title
  when: string; // frontmatter description
  on: boolean;
  rules: string[];
  checks: string[]; // ids from the catalog
  fail?: FailRule;
  tries?: number; // 1 to 3, with "fix"
  approve: boolean;
  keep: { meta: string[]; checks: string[]; extra: string }; // text the editor does not know, written back as it was
  source?: string; // the file as read; saving refuses when the file changed since
}
export interface WorkflowEditData {
  steps: WorkflowStep[];
  catalog: { id: string; label: string; command: string }[];
}

// Beveiliging (6.1): findings of local scanners and AI audits.
export type Severity = "critical" | "high" | "medium" | "low";
export type SecuritySource = "semgrep" | "gitleaks" | "osv" | "live" | "watch" | "outside" | "security-review" | "cloudflare-audit" | "aikido";

export interface Finding {
  key: string; // source + rule + place, stable across runs
  source: SecuritySource;
  rule: string;
  title: string;
  severity: Severity;
  file?: string;
  line?: number;
  commit?: string; // gitleaks: where the secret was committed
  package?: string; // osv: name@version
  url?: string; // live: the address that was tried, without its query
  detail?: string;
  fix?: string; // what to change, for example "update to 0.33.5"
}

// A branch compared with its base (plan 0070, step 6): what the scanners find only on it, and what it no longer has.
export interface BranchScan {
  branch: string;
  base: string;
  commit: string;
  ranAt: number;
  added: Finding[];
  fixed: Finding[];
  same: number;
  errors: { source: SecuritySource; error: string }[];
}

export interface SourceRun {
  source: SecuritySource;
  ranAt?: number;
  error?: string;
  partial?: string; // what this run did not read; the findings are right, but the rest is not known to be clean
  skipped?: string[]; // files it did not read, relative to the project
  site?: string; // live: the origin that was checked
  findings: Finding[];
  resolved: Finding[]; // in the run before this one, not in this one
  branch?: string; // the branch the folder was on; "" on a single commit, undefined for a run from before plan 0089 or without Git
  commit?: string;
}

export interface SecurityOverview {
  runs: SourceRun[]; // last run per source that ever ran or reported
  installed: Record<"semgrep" | "gitleaks" | "osv", boolean>;
  ignored?: string[]; // issue keys (`scanner:` + finding key) ignored as false positives
  branch?: string; // the branch the folder is on now, as in SourceRun
}

// The live check (plan 0090): what the code says there is to try on the project's own site.
export interface LiveTargets {
  routes: LiveRoute[]; // API routes with a GET that changes nothing and no parameter in the path
  logins: LiveLogin[]; // routes that compare a password themselves
  pages: string[]; // static page paths for signing in or for admins
  tables: DataTable[]; // Supabase, from the migrations
  collections: LiveCollection[];
  payloadApi?: string; // Payload's REST prefix, "/api"; absent without Payload
  left?: { routes: number; collections: number }; // not listed: a parameter in the path, or it may change something
}
export interface LiveRoute {
  path: string; // "/api/admin/orders"
  file: string;
  admin: boolean; // under an admin folder
  checked: boolean; // the code has a sign-in check, so an answer means that it does not work
}
export interface LiveLogin {
  path: string;
  file: string;
  user: string; // field names the route reads from the JSON body
  password: string;
}
export interface LiveCollection {
  slug: string;
  file: string;
  auth: boolean;
  fields: string[];
}
export interface LiveCheckState {
  sites: string[]; // origins from Domains and Hosting that may be checked
  proofFile: string; // relative to the project
  proven: boolean; // the proof file holds this computer's line for each of these sites; whether the site serves it is asked when the check starts
  supabase: boolean; // the project uses Supabase, which needs the same file in a bucket
}

// Hosting (4.5): where each environment runs, its last deploy, and whether the project is ready for it.
export type EnvKind = "production" | "staging" | "preview";
export type HostTarget = "vercel" | "amplify" | "vps" | "homeserver" | "other";

export interface EnvironmentConfig {
  kind: EnvKind;
  target: HostTarget;
  branch?: string;
  url?: string;
}

export interface Deployment {
  environment: string; // GitHub's name, "Production", "Preview", "staging"
  state: "success" | "failure" | "error" | "pending" | "queued" | "in_progress" | "inactive" | "none";
  sha: string;
  at: number; // ms
  url?: string;
  logUrl?: string;
  log: { at: number; state: string; text: string }[]; // last state changes, newest last
}

export interface ReadyItem {
  id: "build" | "node" | "env" | "health" | "tunnel";
  label: string;
  state: "ok" | "error" | "none";
  detail: string;
}

export interface HostingEnv extends EnvironmentConfig {
  configured: boolean; // from .nightdog/config.json, else found
  deployment?: Deployment;
  previews?: number; // preview: deploys (distinct commits) in the last 7 days
  ready: ReadyItem[];
}

// Verhuizen (plan 0016): a guided checklist in .nightdog/config.json under hosting.move. Nightdog never moves data or DNS itself.
export type MoveStepId = "ready" | "parallel" | "data" | "dns" | "old";
export interface HostingMove {
  from: HostTarget;
  to: { target: HostTarget; url: string };
  started: number; // ms
  done: MoveStepId[]; // steps the user marked klaar
}
export interface MoveStep {
  id: MoveStepId;
  label: string;
  state: "open" | "klaar"; // bezig comes from the step's Claude task
}
export interface DnsRow {
  name: string;
  type: "A" | "AAAA" | "CNAME" | "ALIAS"; // ALIAS: an apex pointing to a host name (ALIAS, ANAME or flattened CNAME)
  now: string[]; // what the name points to now (CNAME first, else A and AAAA)
  needed: string[];
  stale?: string[]; // records to remove or change, e.g. "AAAA 2001:db8::1"
  ok: boolean;
  error?: string;
}

export interface HostingOverview {
  environments: HostingEnv[];
  github: { state: "ok" } | { state: "off"; reason: string };
  move?: HostingMove & { steps: MoveStep[]; ready: ReadyItem[] }; // ready: the readiness check on the new target
}

// Blog (plan 0023): posts of the project's own Payload, read and written through its running dev server.
export interface BlogMapping {
  title: string; // field names in the posts collection
  slug?: string;
  excerpt?: string;
  body: string; // the richText field (Lexical)
  seo?: string; // group with title and description (the SEO plugin's `meta`)
  date?: string;
  extras?: BlogExtra[]; // category, tags, author and featured image, when the collection has them (plan 0042)
}

// A post field beyond the text: found by the index by name and type; never a read-only or hidden one.
export interface BlogExtra {
  name: string;
  role: "category" | "tags" | "author" | "image";
  type: "relationship" | "select" | "text" | "upload";
  relationTo?: string; // relationship and upload: the one collection it points to
  many: boolean; // hasMany
  options?: string[]; // select
}
export type BlogRef = string | number; // a Payload id, as Payload gives it
export type BlogExtraValue = BlogRef | BlogRef[] | string[] | null;
export interface BlogChoice {
  value: BlogRef;
  label: string;
}
// The featured image's media doc. alt undefined: the media collection has no editable alt field.
export interface BlogMedia {
  id: BlogRef;
  filename?: string;
  width?: number;
  height?: number;
  alt?: string;
  updatedAt?: string;
  thumb?: string; // data: URL, only from the same Payload
  filesize?: number; // bytes
}

export interface BlogPost {
  id: string;
  title: string;
  slug?: string;
  status?: "draft" | "published"; // only when the collection has drafts
  date?: string;
  updatedAt: string;
}

export interface BlogFields {
  title: string;
  slug?: string;
  excerpt?: string;
  description?: string; // meta description
  body: string; // Markdown; nodes it cannot show are kept as `<!-- type n -->` lines
  extra?: Record<string, BlogExtraValue>; // values of the mapping's extras, by field name
}

export interface BlogCheck {
  group: "seo" | "geo";
  state: "ok" | "warn" | "bad";
  text: string;
}

export interface BlogPostDetail extends BlogPost {
  fields: BlogFields;
  checks: BlogCheck[];
}

export type Blog =
  | { state: "none" } // no posts collection in the index
  | { state: "offline"; url: string; collection: string } // no dev server answers
  | { state: "login"; url: string; collection: string; message?: string } // Payload wants a login, or the stored one failed
  | { state: "ready"; url: string; collection: string; file: string; mapping: BlogMapping; signedIn: boolean; drafts: boolean; posts: BlogPost[] };

// Content (plan 0034): the records of the project's own Payload, on the dev server or a hosted environment.
export type ContentTarget = "local" | "production" | "staging";

export interface ContentCollection {
  slug: string;
  file: string;
  label: string; // labels.plural, else the slug
  singular: string; // labels.singular, else the label
  title: string; // the field shown as a record's name (admin.useAsTitle, else the first text field), or "id"
  columns: Field[]; // up to three more simple fields for the table
  fields: Field[]; // every field from the index
  count?: number; // undefined: Payload did not answer (no read access)
  global?: boolean; // a Payload global: one document, no list (plan 0059)
  drafts?: boolean; // versions.drafts in the file: saves can be drafts
  auth?: boolean; // its records are accounts: never deleted from Nightdog
  blog?: BlogMapping; // the posts collection: its records open in the writing view (plan 0080)
}

export type Content =
  | { state: "none" } // no Payload collections in the index
  | { state: "offline"; url: string }
  | { state: "login"; url: string; message?: string }
  | { state: "ready"; url: string; signedIn: boolean; collections: ContentCollection[] };

export type ContentDoc = Record<string, unknown> & { id: string | number; updatedAt?: string; _status?: string };

// One saved version of a record or global (plan 0060), newest first.
export interface ContentVersion {
  id: string;
  updatedAt: string;
  status?: "draft" | "published";
  latest?: boolean; // the version the record has now
  autosave?: boolean;
}

export interface ContentPage {
  docs: ContentDoc[];
  total: number;
  page: number;
  pages: number;
  drafts?: boolean; // the collection has drafts: rows carry _status (plan 0059)
}

// Content in files (plan 0080, part 2): Markdown and MDX in the repository. A save is a commit on a draft pull request.
export interface ContentPull {
  number: number;
  url: string;
}

// other: YAML that Nightdog only shows, as written.
export type ContentFileField = { name: string } & (
  | { type: "text" | "date" | "other"; value: string }
  | { type: "number"; value: number }
  | { type: "boolean"; value: boolean }
  | { type: "list"; value: string[] }
);

export interface ContentFileRow {
  path: string; // from the project folder: "content/blog/hello.mdx"
  title: string; // title in the frontmatter, else the first heading, else the file name
  date?: string; // as written in the frontmatter
  updatedAt?: string; // the last commit that changed it (ISO), or the file's own time when read from the folder
  pull?: ContentPull; // Nightdog's open pull request for this file
}

export interface ContentFileCollection {
  path: string; // the folder: "content/blog"
  label: string;
  total: number; // more than files.length in a large folder: only the newest are listed
  files: ContentFileRow[]; // newest first
}

export interface ContentFiles {
  from: "base" | "folder"; // folder: the working folder, because a pull request is not possible now
  branch?: string; // the base branch, with from: "base"
  locked?: string; // why saving is not possible
  collections: ContentFileCollection[];
}

export interface ContentFile {
  path: string;
  title: string;
  from: "base" | "pull" | "folder"; // pull: Nightdog's open pull request for this file
  branch?: string; // the branch it was read from
  pull?: ContentPull;
  locked?: string; // why saving is not possible
  base: string; // the version that was read; a save must bring it back
  fields: ContentFileField[]; // in the order of the file
  body: string; // Markdown, with each piece of MDX or HTML as a line `<!-- mdx n -->`
  kept: string[]; // those pieces as written; kept[0] is `<!-- mdx 1 -->`
  plain?: boolean; // Nightdog cannot take this file apart: edit `text`, fields and body are empty
  text: string; // the whole file as written
}

// Media library (plan 0062): a record or global that refers to a photo.
export interface MediaUse {
  collection: string; // a collection's or global's slug
  id?: BlogRef; // none for a global
  title: string;
}
export interface MediaFile extends BlogMedia {
  large: boolean; // over 1 MB or wider than 3000 px
}
// A page of one upload collection, newest first. The usage comes separately (MediaUsage), so the grid shows first.
export interface MediaPage {
  collections: string[]; // the upload collections of the project
  collection: string;
  alt: boolean; // the collection has an editable alt field
  docs: MediaFile[];
  total: number;
  page: number;
  pages: number;
}
// Where files are used. complete: false when Nightdog did not read every record (too many, or one it may not read),
// so "not used" is not certain.
export interface MediaUsage {
  uses: Record<string, MediaUse[]>; // per asked file id: the first 50
  complete: boolean;
  checked: number; // records and globals read
}

// A template for a new post (plan 0024): built in, or `.nightdog/templates/blog/<name>.md` in the project.
export interface BlogTemplate {
  name: string; // file name without .md; a project template overrides a built-in with the same name
  label: string;
  title: string;
  excerpt?: string;
  description?: string;
  slug: string; // pattern with {title} and {date}
  body: string; // Markdown
  source: "built-in" | "project";
}

// Vindbaarheid (5.1, 5.2, plan 0020): rules over the live site's pages and public files.
export type FindGroup = "seo" | "tech" | "ai"; // Zoekmachines, Techniek, AI-antwoorden
export type FindCategory = "index" | "sitemap" | "canonical" | "redirect" | "robots" | "speed" | "schema" | "links" | "img" | "meta" | "mobile" | "https" | "content";

export interface FindRule {
  id: string; // "title-long"; the same id on every page, so problems group
  group: FindGroup;
  category: FindCategory;
  state: "ok" | "warning" | "error";
  text: string; // "Titel 72 tekens"
}

export interface FindPage {
  path: string; // "/blog/hello"
  state: "ok" | "noindex" | "redirect" | "error"; // only ok pages get scores
  status: number;
  to?: string; // where a redirect ends: a path, or a full URL on another host
  title?: string;
  description?: string;
  schema: string[]; // JSON-LD @types
  rules: FindRule[];
  seo?: number;
  geo?: number;
  source?: { kind: "code" | "cms"; file: string; collection?: string };
  keyword?: string; // focus keyword the user set in Nightdog (.nightdog/config.json)
}

export interface FindIssue {
  rule: string;
  category: FindCategory;
  severity: "error" | "warning";
  title: string; // "Meta-description ontbreekt"
  paths: string[]; // pages it hits; empty for the site as a whole
  file?: string; // the file to change, when all pages share one
  cms?: string; // the Payload collection, when the content comes from there
  screenOnly?: boolean; // a content heuristic: shown on the screen, not on the Issues page
}

export interface FindBot {
  name: string; // "OAI-SearchBot"
  org: string;
  kind: "search" | "user" | "training";
  allowed: boolean;
}

export interface FindSpeed {
  source: "field" | "lab"; // field: real visitors (CrUX); lab: one Lighthouse run
  lcp?: number; // ms
  inp?: number; // ms, field only
  cls?: number;
}

export interface FindabilityReport {
  site: string; // "https://example.com"
  checkedAt: number;
  pages: FindPage[];
  issues: FindIssue[]; // errors first, then by pages hit
  passed: { category: FindCategory; text: string }[]; // site checks that are in order
  robots: { found: boolean; sitemaps: string[] };
  sitemap: { found: boolean; urls: number };
  llms: { found: boolean; linked: number }; // linked: crawled pages llms.txt links to
  bots: FindBot[];
  speed?: FindSpeed | { error: string };
  total?: number; // pages found, when there are more than were read
  health?: number; // mean SEO score of the indexable pages
  geo?: number;
}

export interface FindabilityOverview {
  site?: string; // the site shown; undefined: no site set, no production address and no domain
  sites: string[]; // the saved list (plan 0025), else the automatic choice alone
  custom: boolean; // the user saved a list in .nightdog/config.json
  report?: FindabilityReport; // last crawl of site
  questions?: string[]; // test questions of site (decision 0031)
  aitest?: AiTestRun; // the last test of site's questions
}

// AI test questions (decision 0031): the site's questions asked to AI models with the user's own keys, on a click.
export type AiProvider = "openai" | "gemini" | "perplexity" | "anthropic";
export interface AiAnswer {
  provider: AiProvider;
  mentioned?: boolean; // the answer names the site's host or brand
  cited?: boolean; // a source on the site's host
  others?: string[]; // other cited domains, most cited first, at most 5
  text?: string; // the answer, cut
  error?: string; // this cell failed; the others went on
}
export interface AiTestRun {
  site: string;
  checkedAt: number;
  providers: AiProvider[]; // the providers that had a key
  results: { question: string; answers: AiAnswer[] }[];
}

// Bing Webmaster Tools with the user's own API key (decision 0030): the last 28 days. No AI citations: Bing's API has none.
export interface BingRow {
  value: string; // a query or a page URL
  clicks: number;
  impressions: number;
  position?: number; // impression-weighted average; undefined when Bing gave none
}
export type BingStats =
  | { state: "ok"; site: string; clicks: number; impressions: number; queries: BingRow[]; pages: BingRow[] }
  | { state: "unverified"; site: string }; // not in the key's account, or not verified there

// Visitors (5.3): numbers from the user's own Rybbit; the API key stays in the OS keychain (decision 0022).
export interface VisitorsConfig {
  provider?: "goatcounter" | "rybbit"; // none: Rybbit, from before GoatCounter could be connected
  url: string; // https://<code>.goatcounter.com, https://app.rybbit.io, or self-hosted
  site?: string; // Rybbit site ID; a GoatCounter address is one site
}

export interface AnalyticsScript {
  provider: "goatcounter" | "rybbit" | "plausible" | "umami" | "google" | "vercel" | "posthog" | "fathom" | "matomo";
  file: string; // where it was found, relative
  url?: string; // GoatCounter and Rybbit: the instance the script reports to
  site?: string; // Rybbit: data-site-id
}

export interface VisitorCount {
  value: string; // a path, a referrer, a country …
  count: number;
  title?: string; // GoatCounter: the page's title
}

export interface VisitorStats {
  days: number;
  visitors: number; // GoatCounter: visits, one per person per page
  change?: number; // GoatCounter: percent against the same days before; none when those had no visits
  // Rybbit only: GoatCounter does not measure these.
  pageviews?: number;
  sessions?: number;
  bounceRate?: number; // percent
  duration?: number; // average session, seconds
  perDay: { day: string; visitors: number; pageviews?: number }[]; // YYYY-MM-DD, oldest first
  pages: VisitorCount[];
  sources: VisitorCount[];
}

// GoatCounter: who visits. A list is empty when GoatCounter has nothing or does not collect it.
export interface VisitorDetails {
  countries: VisitorCount[];
  devices: VisitorCount[];
  browsers: VisitorCount[];
  systems: VisitorCount[];
  languages: VisitorCount[];
}

// The last steps of Set up GoatCounter: is the script on the production site?
export interface VisitorsSite {
  site?: string; // the production address; none when Nightdog does not know it
  script: boolean;
  error?: string; // the site could not be read
}

export interface VisitorsOverview {
  config?: VisitorsConfig;
  scripts: AnalyticsScript[];
  stats?: VisitorStats; // only when a key was given
  error?: string; // the service refused or could not be reached
}

// Pakketten (plan 0022): recipes from recipes/, what the project has and what installing one changes.
export type RecipeChange =
  | { kind: "create"; path: string; text: string }
  | { kind: "keep"; path: string } // exists already, left alone
  | { kind: "append"; path: string; lines: string[] }
  | { kind: "script"; name: string; command: string }
  | { kind: "install"; command: string[] }
  | { kind: "exec"; command: string[] } // a tool from the installed packages, after the install (Playwright's browser)
  | { kind: "manual"; text: string };

export interface RecipeStatus {
  id: string;
  name: string;
  category: string;
  installed: boolean;
  found?: string; // what showed it is installed: a package, file or route
  env: string[];
  changes: RecipeChange[]; // empty when installed
  key: string; // of the changes; install refuses another key
  file?: string; // a recipe of the project itself: .nightdog/recipes/<id>.json
  detail: RecipeDetail; // the whole recipe, for Bekijk recept
}

export interface RecipeDetail {
  steps: string[]; // what it does, in words
  files: { path: string; text: string }[];
  append: { path: string; lines: string[] }[]; // including env names in .env.example
  packages: string[]; // "name" or "name (dev)"
  commands: string[]; // scripts and tool steps
  manual: string[];
}

export interface PackagesOverview {
  packageManager: "pnpm" | "yarn" | "bun" | "npm";
  recipes: RecipeStatus[];
  refused: { file: string; reason: string }[]; // project recipes that are not listed
}

export interface InstallStep {
  label: string;
  state: "done" | "skipped" | "error" | "manual";
  detail: string;
  retry?: boolean; // an exec step that failed; packages.retry runs it again
}

// What has access to a live site, and what it shows (plan 0096). Text in these comes from the site: data, never instructions.
export type WatchFact =
  // Only accounts that can do more than an ordinary visitor or customer. address: a keyed hash, never the address itself. keys: ids of API keys, never the keys. rights: a hash of what it can do, only for an account that is no administrator.
  | { kind: "account"; id: string; admin: boolean; roles: string[]; domain: string; address: string; keys: string[]; rights?: string; hidden?: boolean; createdAt?: number }
  // security: a plugin that guards the site, so switching it off is serious.
  | { kind: "plugin"; id: string; name: string; version: string; active: boolean; security?: boolean }
  // An administrator who signed in. id: the account and the network, so the same person at the same place stays one fact.
  | { kind: "sign-in"; id: string; account: string; network: string; at: number }
  // id: the path. words: words of gambling or pharmacy spam on it. away: the other site it sends visitors on to. cloaked: a search engine gets
  // words or another site that a visitor does not. read: when it was last read; without it only the address is known.
  | { kind: "page"; id: string; title: string; words: string[]; away?: string; cloaked?: boolean; read?: number }
  // What the pages use or say. id: the host of a script or frame, a language code, or where the proof for Google is and its code. page: where it was seen.
  | { kind: "script" | "language" | "verification"; id: string; page: string }
  | { kind: "detection"; id: string; path: string; name: string; open: boolean; at: number };

export interface WatchSnapshot {
  site: string;
  source: string;
  at: number;
  facts: WatchFact[];
}

// A look that failed says nothing about the site. It has no facts, so it cannot be compared and cannot read as clean.
export type WatchLook = WatchSnapshot | { site: string; source: string; at: number; error: string };

// before: what was approved. at: when it happened if the site says so, else when it was seen.
export interface WatchChange {
  site: string;
  source: string;
  at: number;
  what: "new" | "changed" | "gone";
  fact: WatchFact;
  before?: WatchFact;
}

export type WatchLevel = "critical" | "warning" | "quiet";

export interface WatchAlert {
  level: Exclude<WatchLevel, "quiet">;
  at: number;
  sites: string[];
  changes: WatchChange[];
}

// One change that still needs the user. id: of what the user saw, so *This was me* never confirms something newer.
export interface WatchItem extends WatchChange {
  id: string;
  level: WatchLevel;
  first: boolean; // was there at the first look
  title: string;
  detail: string;
  todo: string[];
  url?: string; // where to look at it on the site
}

// *Who has access* for one site. Without checkedAt nothing was ever read.
export interface WatchState {
  sites: string[]; // the project's own sites
  site?: string;
  checkedAt?: number;
  problem?: { at: number; text: string; silent: boolean }; // the last look failed. silent: it worked before, and now the site answers without the list
  outdated?: boolean; // a newer version of the plugin came with this app
  dropped?: boolean; // watched here, but no longer one of the project's sites
  notes?: string[]; // what the last look did not see
  partly?: boolean; // part of the site was not read, so nothing changed only counts for the rest
  untrusted?: boolean; // the file with what was confirmed was changed or removed by something else, so nothing counts as confirmed
  items: WatchItem[];
  confirmed: number;
  history: { at: number; text: string }[]; // newest first
}

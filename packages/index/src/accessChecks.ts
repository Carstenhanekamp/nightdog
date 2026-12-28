import type { DataTable, IndexedFile, Issue, Policy } from "@nightdog/protocol";

// Doors that stand open (plan 0084): read from the code, nothing is tried on a database or a live site.
export const andList = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : words[0]);

// A secret under a name that the build puts in the browser. From the name in the code; `.env` is never read. One per name: it is one key to replace.
export function secretIssues(files: IndexedFile[]): Issue[] {
  const used = new Map<string, { file: string; line: number }[]>();
  for (const f of [...files].sort((a, b) => (a.path < b.path ? -1 : 1))) for (const [name, line] of f.secrets ?? []) used.set(name, [...(used.get(name) ?? []), { file: f.path, line }]);
  return [...used].map(([name, places]) => ({
    key: `access:public-secret:${places[0].file}#${name}`,
    source: "access",
    severity: "error",
    title: `${name} is a secret with a public name`,
    place: places[0],
    area: "security",
    fix: `A name that starts with ${name.startsWith("VITE_") ? "VITE_" : "NEXT_PUBLIC_"} is written into the browser's code wherever a page uses it${places.length > 1 ? `; ${places.length} files use this one` : ""}. Use the secret only on the server, in an API route or server action that checks who is asking, under a name without that start. Change the name in .env.example too, but never write a value anywhere. Tell me to make a new key at the service and to withdraw the old one: if a page used it, whoever visited the site may have it.`,
  }));
}

const NEW_MIGRATION = "Write it as a new migration in supabase/migrations; never edit an old one.";
type Command = Exclude<Policy["command"], "all">;
const WRITES: Command[] = ["insert", "update", "delete"];
const always = (condition: string | undefined) => /^(?:select)?(?:true(?:::bool(?:ean)?)?|1=1)$/i.test((condition ?? "").replace(/[\s()]/g, ""));
// A condition about the row alone, such as `status = 'published'`: a stranger passes it as well as anyone. Not when it may look at who asks:
// a function that is not the database's own, another table, or a word for the user.
const OWN = /\b(?:and|or|not|in|any|all|is|between|like|ilike|then|else|when|array|(?:char_|octet_|array_)?length|cardinality|lower|upper|b?trim|coalesce|nullif|now|date_trunc|jsonb?_typeof)\s*\(/gi;
function anyone(condition: string | undefined): boolean {
  if (always(condition)) return true;
  const text = (condition ?? "").replace(/'[^']*'/g, "''").replaceAll('"', "");
  return !!text && !/\bauth\s*\.|\bselect\b|\b(?:current_\w+|session_user|user)\b|[\w$]\s*\(/i.test(text.replace(OWN, "+(")) && !/^[\s(]*(?:false|\d+\s*(?:=|<>|!=)\s*\d+)[\s)]*$/i.test(text);
}
// `auth.uid() = user_id`: someone with an account can make any row theirs. Not for the key of the row itself, which exists once.
const ownRow = (check: string) => !/\b(?:and|or|not)\b/i.test(check) && /^(?:(?:select)?auth\.uid(?:asuid)?(?:::text)?=(?!id$)\w+|(?!id=)\w+(?:::text)?=(?:select)?auth\.uid(?:asuid)?(?:::text)?)$/i.test(check.replace(/[\s()"]/g, ""));
// A name out of the project's SQL, for a text an agent follows: one line, cut off, and quoted as SQL wants it.
const quoted = (name: string) => `"${name.replace(/[\p{C}\p{Z}]+/gu, " ").trim().slice(0, 63).replaceAll('"', '""')}"`;

// What the policies let a role do with rows that are not its own, with the policies that say so.
// Postgres also asks the select policies when a change says which rows it is about, and Supabase takes no change that does not.
function opens(policies: Policy[], role: "anon" | "authenticated", may: Command[]): { does: Command[]; by: Policy[] } {
  const holds = (c: Command) => (p: Policy) => (p.command === "all" || p.command === c) && (p.roles.includes("public") || p.roles.includes(role));
  const narrowed = (c: Command) => policies.some((p) => p.restrictive && holds(c)(p) && [p.using, p.check].some((x) => x && !anyone(x))); // what is left is not clear from the text
  const free = (c: Command, rule: (p: Policy) => boolean) => (may.includes(c) && !narrowed(c) ? policies.filter((p) => !p.restrictive && holds(c)(p) && rule(p)) : []);
  const reads = free("select", (p) => anyone(p.using)).length > 0;
  const by = {
    insert: free("insert", (p) => always(p.check ?? p.using)),
    // A visitor has no id, so a check on whose row it becomes stops them.
    update: reads ? free("update", (p) => always(p.using) && (!p.check || anyone(p.check) || (role === "authenticated" && ownRow(p.check)))) : [],
    delete: reads ? free("delete", (p) => always(p.using)) : [],
  };
  const does = WRITES.filter((c) => by[c as keyof typeof by].length);
  return { does, by: [...new Set(does.flatMap((c) => by[c as keyof typeof by]))] };
}

// Supabase tables that a stranger, or every signed-in user, can change through the API. Reading alone is no issue: public content.
// shortcut: only `public`; not views, storage and what a function lets through.
export function supabaseIssues(tables: DataTable[]): Issue[] {
  return tables.flatMap((t): Issue[] => {
    if (t.source !== "supabase" || !t.api || t.rls === undefined || t.name.includes(".")) return [];
    // The key names the migration that made the table, so it stays the same when a later one changes the rule.
    const issue = (rule: string, severity: Issue["severity"], who: string, commands: Command[], file: string, fix: string): Issue => ({
      key: `access:${rule}:${t.file}#${t.name}`,
      source: "access",
      severity,
      title: `${who} can ${andList(commands.map((c) => (c === "insert" ? "add to" : c)))} ${t.name}`,
      place: { file },
      area: "database",
      fix: `${fix} ${NEW_MIGRATION}`,
    });

    if (!t.rls) {
      const fix = `Row level security is off, so the key in the browser is enough to do this. Turn it on: alter table ${quoted(t.name)} enable row level security. That closes the table for everyone but the server, so add a policy for each thing the site does with it from the browser, for example that people see and change only their own rows: using ((select auth.uid()) = user_id).`;
      const [visitor, user] = [t.api.anon, t.api.authenticated].map((may) => WRITES.filter((c) => may.includes(c) && (c === "insert" || may.includes("select"))));
      if (visitor.length) return [issue("rls-off", "error", "Anyone", visitor, t.file, fix)];
      return user.length ? [issue("rls-off-users", "warning", "Every signed-in user", user, t.file, fix)] : [];
    }

    const policies = t.policies ?? [];
    const fix = (by: Policy[], visitors = false) =>
      `${by.length > 1 ? `The policies ${andList(by.map((p) => quoted(p.name)))} do` : `The policy ${quoted(by[0].name)} does`} not check whose row it is${visitors ? ", also when nobody is signed in. A policy for the server is not needed: the service role skips them all" : ""}. Replace ${by.length > 1 ? "each" : "it"} by one that says whose row it is, for example using ((select auth.uid()) = user_id), with the same with check for new and changed rows.`;
    const changes = (does: Command[]) => does.some((c) => c !== "insert");
    const [visitor, signedIn] = [opens(policies, "anon", t.api.anon), opens(policies, "authenticated", t.api.authenticated)];
    if (changes(visitor.does)) return [issue("policy-open", "error", "Anyone", visitor.does, visitor.by[0].file, fix(visitor.by, true))];
    return [
      ...(visitor.does.length ? [issue("policy-insert", "warning", "Anyone", visitor.does, visitor.by[0].file, `The policy ${quoted(visitor.by[0].name)} lets everyone add rows without signing in. Right for a form that visitors fill in; then ignore this. If not, add to authenticated and a with check that says whose row it is.`)] : []),
      ...(changes(signedIn.does) ? [issue("policy-users", "warning", "Every signed-in user", signedIn.does, signedIn.by.find((p) => p.command !== "insert")!.file, `${fix(signedIn.by)} If only people you trust can get an account, this can be on purpose; then ignore it.`)] : []),
    ];
  });
}

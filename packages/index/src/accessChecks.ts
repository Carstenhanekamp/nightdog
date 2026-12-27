import type { DataTable, Issue, Policy } from "@nightdog/protocol";

// Doors that stand open (plan 0084): read from the code, nothing is tried on a database or a live site.
export const andList = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : words[0]);

const NEW_MIGRATION = "Write it as a new migration in supabase/migrations; never edit an old one.";
type Command = Exclude<Policy["command"], "all">;
const WRITES: Command[] = ["insert", "update", "delete"];
const always = (condition: string | undefined) => /^[\s(]*true[\s)]*$/i.test(condition ?? "");

// What a policy lets through for every row. Without `with check`, `using` counts for new rows too.
function opens(p: Policy): Command[] {
  const can = (c: Command) => p.command === "all" || p.command === c;
  return WRITES.filter((c) => can(c) && always(c === "insert" ? (p.check ?? (p.command === "all" ? p.using : undefined)) : p.using));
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
    const [visitor, user] = [t.api.anon, t.api.authenticated].map((may) => WRITES.filter((c) => may.includes(c)));

    if (!t.rls) {
      const fix = `Row level security is off, so the key in the browser is enough to do this. Turn it on: alter table ${t.name} enable row level security. That closes the table for everyone but the server, so add a policy for each thing the site does with it from the browser, for example that people see and change only their own rows: using ((select auth.uid()) = user_id).`;
      if (visitor.length) return [issue("rls-off", "error", "Anyone", visitor, t.file, fix)];
      return user.length ? [issue("rls-off", "warning", "Every signed-in user", user, t.file, fix)] : [];
    }

    const policies = t.policies ?? [];
    if (policies.some((p) => p.restrictive)) return []; // it narrows the others; what is left is not clear from the text
    const open = (role: "anon" | "authenticated", may: Command[]) => {
      const mine = policies.filter((p) => p.roles.includes("public") || p.roles.includes(role)).map((p) => ({ p, does: opens(p).filter((c) => may.includes(c)) })).filter((x) => x.does.length);
      return { does: WRITES.filter((c) => mine.some((x) => x.does.includes(c))), first: (mine.find((x) => x.does.some((c) => c !== "insert")) ?? mine[0])?.p };
    };
    const fix = (p: Policy) => `The policy "${p.name}" is always true, so it checks nothing${p.roles.includes("public") ? " and holds for everyone, also without signing in. A policy for the server is not needed: the service role skips them all" : ""}. Replace it by one that says whose row it is, for example using ((select auth.uid()) = user_id), with the same with check for new rows.`;
    const anyone = open("anon", visitor);
    if (anyone.does.some((c) => c !== "insert")) return [issue("policy-open", "error", "Anyone", anyone.does, anyone.first!.file, fix(anyone.first!))];
    const signedIn = open("authenticated", user);
    return [
      ...(anyone.does.length ? [issue("policy-insert", "warning", "Anyone", anyone.does, anyone.first!.file, `The policy "${anyone.first!.name}" lets everyone add rows without signing in. Right for a form that visitors fill in; then ignore this. If not, add to authenticated and a with check that says whose row it is.`)] : []),
      ...(signedIn.does.some((c) => c !== "insert") ? [issue("policy-users", "warning", "Every signed-in user", signedIn.does, signedIn.first!.file, `${fix(signedIn.first!)} If only people you trust can get an account, this can be on purpose; then ignore it.`)] : []),
    ];
  });
}

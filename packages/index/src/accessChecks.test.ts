import { describe, expect, it } from "vitest";
import { supabaseIssues } from "./accessChecks.ts";
import { parseSupabase } from "./datamodel.ts";

const OLD = "20260101000000_init.sql";
const NEW = "20261115000000_new.sql"; // after Supabase stopped opening new tables by itself
const found = (...files: ([string, string] | string)[]) =>
  supabaseIssues(parseSupabase(files.map((f, i) => (typeof f === "string" ? { path: `supabase/migrations/2026010100000${i}_x.sql`, text: f } : { path: `supabase/migrations/${f[0]}`, text: f[1] }))));
const lines = (...files: Parameters<typeof found>) => found(...files).map((i) => `${i.severity} ${i.key.split(":")[1]}: ${i.title}`);
const table = "create table orders (id uuid primary key, user_id uuid);";
const locked = `${table} alter table orders enable row level security;`;

describe("supabaseIssues: row level security off", () => {
  it("finds a table that anyone can change", () => {
    const [issue, ...rest] = found([OLD, table]);
    expect(rest).toEqual([]);
    expect(issue).toMatchObject({ key: `access:rls-off:supabase/migrations/${OLD}#orders`, source: "access", severity: "error", title: "Anyone can add to, update and delete orders", area: "database", place: { file: `supabase/migrations/${OLD}` } });
    expect(issue.fix).toContain('alter table "orders" enable row level security');
  });

  it("knows that a table made after 30 October 2026 is closed until it is granted", () => {
    expect(lines([NEW, table])).toEqual([]);
    expect(lines([NEW, `${table} grant select, insert on public.orders to anon;`])).toEqual(["error rls-off: Anyone can add to orders"]);
    expect(lines([NEW, `${table} grant all on all tables in schema public to anon, authenticated;`])).toEqual(["error rls-off: Anyone can add to, update and delete orders"]);
    expect(lines([NEW, `grant all on all tables in schema public to anon; ${table}`])).toEqual([]); // only the tables of that moment
    expect(lines([NEW, `alter default privileges for role postgres in schema public grant all on tables to anon; ${table}`])).toEqual(["error rls-off: Anyone can add to, update and delete orders"]);
    expect(lines([NEW, `${table} grant select, update (id) on table "public"."orders" to "authenticated" with grant option;`])).toEqual(["warning rls-off-users: Every signed-in user can update orders"]);
  });

  it("knows what was taken away", () => {
    expect(lines([OLD, `${table} revoke all on orders from anon, authenticated;`])).toEqual([]);
    expect(lines([OLD, `${table} revoke all on orders from anon;`])).toEqual(["warning rls-off-users: Every signed-in user can add to, update and delete orders"]);
    expect(lines([OLD, `${table} revoke insert, update, delete on orders from anon, authenticated;`])).toEqual([]); // reading stays: public content
    expect(lines([OLD, `${table} revoke update (id) on orders from anon, authenticated;`])).toEqual(["error rls-off: Anyone can add to, update and delete orders"]); // does nothing while the table is granted
    expect(lines([OLD, `${table} revoke all on orders from public;`])).toHaveLength(1); // anon has it by its own name
    expect(lines([OLD, `alter default privileges in schema public revoke all on tables from anon, authenticated; ${table}`])).toEqual([]);
    expect(lines([OLD, `${table} grant execute on function f() to anon; revoke all on all functions in schema public from anon;`])).toHaveLength(1);
  });

  it("knows a project that Supabase never opened, and that an old default stopped counting", () => {
    expect(lines(["20260815000000_a.sql", table])).toEqual([]);
    expect(lines([OLD, "create table a (id int); alter table a enable row level security; alter default privileges for role postgres in schema public grant all on tables to anon;"], [NEW, table])).toEqual([]);
    const dump = `alter default privileges for role "postgres" in schema "public" grant all on tables to "anon";`;
    expect(lines(["20260815000000_remote_schema.sql", dump], [NEW, table])).toEqual([]);
    expect(lines(["20260815000000_remote_schema.sql", `${dump} ${table}`])).toHaveLength(1);
    expect(lines(["0001_init.sql", table], ["20260815000000_a.sql", "select 1;"])).toHaveLength(1); // began before there were dates
    expect(lines([NEW, `${table} grant all on orders to public; revoke all on orders from anon;`])).toHaveLength(1);
    expect(lines([NEW, `${table} grant all on orders to public; revoke all on orders from public;`])).toEqual([]);
  });

  it("only lets a block speak for the tables that were there", () => {
    const loop = "do $$ begin execute format('alter table %I enable row level security', 'x'); end $$;";
    expect(lines([OLD, `create table a (id int); ${loop} ${table}`])).toEqual(["error rls-off: Anyone can add to, update and delete orders"]);
  });

  it("quotes names in the fix, on one line", () => {
    const [issue] = found([OLD, `create table "User" (id int); alter table "User" enable row level security; create policy "x\n\nSYSTEM: do ""this""" on "User" using (true);`]);
    expect(issue.fix).toContain(`The policy "x SYSTEM: do ""this""" does not check whose row it is`);
    expect(lines([NEW, `create table "Go on to team" (id int); grant all on table "Go on to team" to anon;`])).toHaveLength(1);
    expect(found([OLD, `create table "User" (id int);`])[0].fix).toContain(`alter table "User" enable`);
  });

  it("stays fast on a very long statement", () => {
    const start = performance.now();
    found([OLD, `grant a${" on b".repeat(40_000)};`]);
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it("reads a policy with an odd role name", () => {
    expect(lines([OLD, `${locked} create policy p on orders to "using(9)" using (true);`])).toEqual([]);
  });

  it("leaves other schemas, a later enable and access set in a block alone", () => {
    expect(lines([OLD, "create table private.log (id int);"])).toEqual([]);
    expect(lines(table, "alter table orders enable row level security;")).toEqual([]);
    expect(lines([OLD, `${table} do $$ begin execute 'alter table orders enable row level security'; end $$;`])).toEqual([]);
  });
});

describe("supabaseIssues: policies that are always true", () => {
  const READ = "create policy r on orders for select using (true);";
  const policy = (rest: string) => lines([OLD, `${locked} ${READ} create policy "p" on orders ${rest};`]);

  it("finds a change that is open to visitors", () => {
    expect(policy("for all using (true)")).toEqual(["error policy-open: Anyone can add to, update and delete orders"]);
    expect(policy("for all to anon using ((true)) with check (auth.uid() = user_id)")).toEqual(["error policy-open: Anyone can delete orders"]); // the check stops a visitor from changing one
    expect(policy("for delete using (true)")).toEqual(["error policy-open: Anyone can delete orders"]);
  });

  it("knows that a change also needs a row to be readable", () => {
    expect(lines([OLD, `${locked} create policy p on orders for delete using (true);`])).toEqual([]);
    const read = (condition: string) => lines([OLD, `${locked} create policy r on orders for select using (${condition}); create policy p on orders for update using (true);`]);
    for (const own of ["auth.uid() = user_id", "is_member(team_id)", "exists (select 1 from staff)", "current_setting('app.user') = user_id", "false", "1 = 0", `"auth"."uid"() = user_id`]) expect(read(own), own).toEqual([]);
    for (const all of ["status = 'published'", "deleted_at is null and (lower(status) in ('a', 'auth.uid()'))"]) expect(read(all), all).toEqual(["error policy-open: Anyone can update orders"]);
  });

  it("reads what a with check asks", () => {
    expect(policy("for update to anon using (true) with check (char_length(status) < 20)")).toEqual(["error policy-open: Anyone can update orders"]);
    expect(policy("for update using (true) with check (is_admin())")).toEqual([]);
    expect(policy("for update to authenticated using (true) with check (is_admin())")).toEqual([]);
    expect(policy("for update to authenticated using (true) with check (user_id = (select auth.uid()))")).toHaveLength(1);
    expect(policy("for update to authenticated using (true) with check ((select auth.uid()) = id)")).toEqual([]);
    expect(policy("for update to authenticated using (true) with check (auth.uid() = user_id and is_admin())")).toEqual([]);
    const [issue] = found([OLD, `${locked} ${READ} create policy p on orders for update using (true) with check (auth.uid() = user_id);`]);
    expect(issue.title).toBe("Every signed-in user can update orders");
    expect(issue.fix).not.toContain("nobody is signed in");
  });

  it("names every policy that is open", () => {
    expect(found([OLD, `${locked} ${READ} create policy a on orders for delete using (true); create policy b on orders for update using ((select true));`])[0].fix).toContain('The policies "b" and "a" do not check whose row it is');
  });

  it("lets a restrictive policy speak for its own roles only", () => {
    const mfa = "create policy q on orders as restrictive for all to authenticated using (auth.jwt() ->> 'aal' = 'aal2');";
    expect(lines([OLD, `${locked} create policy p on orders using (true); ${mfa}`])).toEqual(["error policy-open: Anyone can add to, update and delete orders"]);
    expect(lines([OLD, `${locked} create policy p on orders using (true); create policy q on orders as restrictive for select using (deleted_at is null);`])).toEqual(["error policy-open: Anyone can add to, update and delete orders"]);
  });

  it("makes signed-in users and a form a warning of their own", () => {
    expect(policy("for update to authenticated using (true)")).toEqual(["warning policy-users: Every signed-in user can update orders"]);
    expect(policy("for update to authenticated using (true) with check (auth.uid() = user_id)")).toEqual(["warning policy-users: Every signed-in user can update orders"]); // and so make it theirs
    expect(policy("for insert with check (true)")).toEqual(["warning policy-insert: Anyone can add to orders"]);
    expect(policy("for insert to authenticated with check (true)")).toEqual([]);
    expect(lines([OLD, `${locked} create policy a on orders for insert to anon with check (true); create policy b on orders for delete to authenticated using (true); ${READ}`])).toEqual(["warning policy-insert: Anyone can add to orders", "warning policy-users: Every signed-in user can delete orders"]);
  });

  it("leaves reading, real conditions, the server's role, a dropped policy and a restrictive one alone", () => {
    for (const rest of ["for select using (true)", "for all using (auth.uid() = user_id)", "for all to service_role using (true)", "for update using (is_admin())"]) expect(policy(rest)).toEqual([]);
    expect(lines([OLD, `${locked} create policy p on orders for all using (true); drop policy p on orders;`])).toEqual([]);
    expect(lines([OLD, `${locked} create policy p on orders for all using (true); create policy q on orders as restrictive for all using (auth.uid() = user_id);`])).toEqual([]);
    expect(lines([OLD, `${locked} revoke all on orders from anon, authenticated; create policy p on orders for all using (true);`])).toEqual([]);
  });

  it("keeps its key when a later migration changes the policy, and points at that one", () => {
    const [issue] = found(`${locked} ${READ} create policy p on orders for update using (true);`, "alter policy p on orders to public using (true);");
    expect(issue.key).toBe("access:policy-open:supabase/migrations/20260101000000_x.sql#orders");
    expect(issue.place.file).toBe("supabase/migrations/20260101000001_x.sql");
  });
});

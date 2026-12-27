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
    expect(issue.fix).toContain("alter table orders enable row level security");
  });

  it("knows that a table made after 30 October 2026 is closed until it is granted", () => {
    expect(lines([NEW, table])).toEqual([]);
    expect(lines([NEW, `${table} grant select, insert on public.orders to anon;`])).toEqual(["error rls-off: Anyone can add to orders"]);
    expect(lines([NEW, `${table} grant all on all tables in schema public to anon, authenticated;`])).toEqual(["error rls-off: Anyone can add to, update and delete orders"]);
    expect(lines([NEW, `grant all on all tables in schema public to anon; ${table}`])).toEqual([]); // only the tables of that moment
    expect(lines([NEW, `alter default privileges for role postgres in schema public grant all on tables to anon; ${table}`])).toEqual(["error rls-off: Anyone can add to, update and delete orders"]);
    expect(lines([NEW, `${table} grant update (id) on table "public"."orders" to "authenticated" with grant option;`])).toEqual(["warning rls-off: Every signed-in user can update orders"]);
  });

  it("knows what was taken away", () => {
    expect(lines([OLD, `${table} revoke all on orders from anon, authenticated;`])).toEqual([]);
    expect(lines([OLD, `${table} revoke all on orders from anon;`])).toEqual(["warning rls-off: Every signed-in user can add to, update and delete orders"]);
    expect(lines([OLD, `${table} revoke insert, update, delete on orders from anon, authenticated;`])).toEqual([]); // reading stays: public content
    expect(lines([OLD, `${table} revoke all on orders from public;`])).toHaveLength(1); // anon has it by its own name
    expect(lines([OLD, `alter default privileges in schema public revoke all on tables from anon, authenticated; ${table}`])).toEqual([]);
    expect(lines([OLD, `${table} grant execute on function f() to anon; revoke all on all functions in schema public from anon;`])).toHaveLength(1);
  });

  it("leaves other schemas, a later enable and access set in a block alone", () => {
    expect(lines([OLD, "create table private.log (id int);"])).toEqual([]);
    expect(lines(table, "alter table orders enable row level security;")).toEqual([]);
    expect(lines([OLD, `${table} do $$ begin execute 'alter table orders enable row level security'; end $$;`])).toEqual([]);
  });
});

describe("supabaseIssues: policies that are always true", () => {
  const policy = (rest: string) => lines([OLD, `${locked} create policy "p" on orders ${rest};`]);

  it("finds a change that is open to visitors", () => {
    expect(policy("for all using (true)")).toEqual(["error policy-open: Anyone can add to, update and delete orders"]);
    expect(policy("for all to anon using ((true)) with check (auth.uid() = user_id)")).toEqual(["error policy-open: Anyone can update and delete orders"]);
    expect(policy("for delete using (true)")).toEqual(["error policy-open: Anyone can delete orders"]);
  });

  it("makes signed-in users and a form a warning of their own", () => {
    expect(policy("for update to authenticated using (true)")).toEqual(["warning policy-users: Every signed-in user can update orders"]);
    expect(policy("for insert with check (true)")).toEqual(["warning policy-insert: Anyone can add to orders"]);
    expect(policy("for insert to authenticated with check (true)")).toEqual([]);
    expect(lines([OLD, `${locked} create policy a on orders for insert to anon with check (true); create policy b on orders for delete to authenticated using (true);`])).toEqual(["warning policy-insert: Anyone can add to orders", "warning policy-users: Every signed-in user can delete orders"]);
  });

  it("leaves reading, real conditions, the server's role, a dropped policy and a restrictive one alone", () => {
    for (const rest of ["for select using (true)", "for all using (auth.uid() = user_id)", "for all to service_role using (true)", "for update using (is_admin())"]) expect(policy(rest)).toEqual([]);
    expect(lines([OLD, `${locked} create policy p on orders for all using (true); drop policy p on orders;`])).toEqual([]);
    expect(lines([OLD, `${locked} create policy p on orders for all using (true); create policy q on orders as restrictive for all using (auth.uid() = user_id);`])).toEqual([]);
    expect(lines([OLD, `${locked} revoke all on orders from anon, authenticated; create policy p on orders for all using (true);`])).toEqual([]);
  });

  it("keeps its key when a later migration changes the policy, and points at that one", () => {
    const [issue] = found(`${locked} create policy p on orders for update using (true);`, "alter policy p on orders to public using (true);");
    expect(issue.key).toBe("access:policy-open:supabase/migrations/20260101000000_x.sql#orders");
    expect(issue.place.file).toBe("supabase/migrations/20260101000001_x.sql");
  });
});

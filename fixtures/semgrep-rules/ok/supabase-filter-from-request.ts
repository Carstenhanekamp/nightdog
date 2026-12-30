export async function GET(request: Request) {
  const q = new URL(request.url).searchParams.get("q") ?? "";
  await supabase.from("plants").select().ilike("name", `%${q}%`);
  await supabase.from("plants").select().filter("name", "eq", q);
  const clean = q.replace(/[^a-z0-9 ]/gi, "");
  const { data } = await supabase.from("plants").select().or(`name.ilike.%${clean}%,family.ilike.%${clean}%`);
  return Response.json(data);
}

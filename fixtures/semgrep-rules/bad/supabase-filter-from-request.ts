export async function GET(request: Request) {
  const q = new URL(request.url).searchParams.get("q");
  const { data } = await supabase.from("plants").select().or(`name.ilike.%${q}%,family.ilike.%${q}%`); // finds
  return Response.json(data);
}

export default async function Page({ searchParams }: { searchParams: Promise<{ ids?: string }> }) {
  const { ids } = await searchParams;
  return supabase.from("plants").select().filter("id", "in", `(${ids})`); // finds
}

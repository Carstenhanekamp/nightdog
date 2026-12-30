const HOSTS = new Set(["images.example.com"]);

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const q = req.nextUrl.searchParams.get("q");
  await fetch(`https://api.example.com/plants/${id}`);
  await fetch(`${process.env.API_URL}/plants/${id}?q=${q}`);
  await fetch(`https://${process.env.API_HOST}/plants/${id}`);
  await fetch(API + "/plants/" + id);
  await fetch("https://api.example.com/plants/" + id);
  const api = new URL("https://api.example.com/plants");
  api.searchParams.set("q", q);
  await fetch(api);
  await fetch("https://api.example.com/plants", { method: "POST", body: JSON.stringify(await req.json()) });
  const plant = await db.plant.findUnique({ where: { id } });
  await fetch(plant.webhook);
  const image = new URL(req.nextUrl.searchParams.get("image"));
  if (!HOSTS.has(image.hostname)) return new Response(null, { status: 400 });
  return fetch(image);
}

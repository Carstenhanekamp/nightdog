export async function GET(req: NextRequest) {
  const url = req.nextUrl.searchParams.get("url");
  const page = await fetch(url!); // finds
  const shop = req.nextUrl.searchParams.get("shop");
  await axios.get(`https://${shop}.plants.example/api`); // finds
  await fetch(new URL(url)); // finds
  const target = "https://" + shop;
  await fetch(target); // finds
  return new Response(page.body);
}

export async function POST(req: NextRequest) {
  const { webhook } = z.object({ webhook: z.string().url() }).parse(await req.json());
  await axios({ method: "post", url: webhook }); // finds
}

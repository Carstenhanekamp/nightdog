export default async function Page({ searchParams }: { searchParams: Promise<{ q: string }> }) {
  const { q } = await searchParams;
  return <h1 dangerouslySetInnerHTML={{ __html: `Results for ${q}` }} />; // finds
}

export async function GET(req: Request) {
  const name = new URL(req.url).searchParams.get("name");
  return new Response(`<h1>${name}</h1>`, { headers: { "Content-Type": "text/html" } }); // finds
}

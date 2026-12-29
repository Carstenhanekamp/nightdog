export async function POST(req: Request) {
  const { formula } = await req.json();
  const add = new Function("a", "b", "return a + b");
  return Response.json([add(1, 2), JSON.parse(formula)]);
}

export async function POST(req: Request) {
  const { token, email, filter } = await req.json();
  await User.findOne({ resetToken: String(token) });
  await User.findOne({ email });
  if (typeof filter !== "string") return new Response(null, { status: 400 });
  await User.findOne({ code: filter });
  const parsed = schema.parse(await req.json());
  await User.findOne({ token: parsed.token });
  const body = await req.json();
  return Response.json(body.plants.find((p) => p.id === body.id));
}

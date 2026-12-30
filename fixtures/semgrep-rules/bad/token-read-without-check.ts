export async function GET(req: NextRequest) {
  const token = req.headers.get("authorization")?.replace("Bearer ", "");
  const user = jwt.decode(token); // finds
  return Response.json(await getOrders(user.id));
}

export async function middleware(req: NextRequest) {
  const claims = decodeJwt(req.cookies.get("session")?.value ?? ""); // finds
  if (claims.role !== "admin") return NextResponse.redirect(new URL("/", req.url));
}

export async function GET(request: NextRequest, { params }) {
  const { searchParams, origin } = new URL(request.url);
  const next = searchParams.get("next") ?? "/";
  if (searchParams.get("a")) return NextResponse.redirect(new URL("/login", request.url));
  if (searchParams.get("b")) return NextResponse.redirect(`${origin}/plants?from=${next}`);
  if (searchParams.get("c")) redirect(`/plants/${searchParams.get("id")}`);
  if (searchParams.get("d")) redirect(`/login?next=${encodeURIComponent(next)}`);
  if (searchParams.get("e")) redirect(safePath(next));
  const target = new URL(next, origin);
  if (target.origin === origin) return NextResponse.redirect(target);
  const path = next.startsWith("/") && !next.startsWith("//") ? next : "/";
  return NextResponse.redirect(new URL(path, origin));
}

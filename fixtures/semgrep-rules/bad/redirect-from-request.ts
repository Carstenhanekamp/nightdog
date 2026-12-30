export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const next = searchParams.get("next") ?? "/";
  if (searchParams.get("old")) return NextResponse.redirect(new URL(next, request.url)); // finds
  return NextResponse.redirect(next); // finds
}

export async function signIn(formData: FormData) {
  "use server";
  const to = formData.get("redirectTo") as string;
  redirect(to || "/dashboard"); // finds
}

export default function handler(req, res) {
  res.redirect(302, req.query.returnTo); // finds
}

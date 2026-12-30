export async function signIn(token: string) {
  const jar = await cookies();
  (await cookies()).set("session", token); // finds
  const cookieStore = await cookies();
  cookieStore.set("auth-token", token, { path: "/", maxAge: 3600 }); // finds
  const res = NextResponse.json({});
  res.cookies.set("session", token, { httpOnly: false }); // finds
  res.cookies.set({ name: "session", value: token, path: "/" }); // finds
}

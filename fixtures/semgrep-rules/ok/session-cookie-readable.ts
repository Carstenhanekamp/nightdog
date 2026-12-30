export async function signIn(token: string, options) {
  const cookieStore = await cookies();
  cookieStore.set("session", token, { httpOnly: true, secure: true, sameSite: "lax" });
  cookieStore.set("session", token, options);
  cookieStore.set("session", token, { ...options, path: "/" });
  cookieStore.set("session", "", { maxAge: 0 });
  cookieStore.set("csrf-token", token);
  cookieStore.set("theme", "dark");
  const res = NextResponse.json({});
  res.cookies.set({ name: "session", value: token, httpOnly: true });
  cache.set("session", token);
}

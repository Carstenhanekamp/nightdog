export async function GET(req: NextRequest) {
  const token = req.headers.get("authorization")?.replace("Bearer ", "");
  const { kid } = jwt.decode(token, { complete: true }).header;
  const user = jwt.verify(token, await getKey(kid));
  return Response.json(await getOrders(user.id));
}

export function expiresAt(idToken: string) {
  return decodeJwt(idToken).exp;
}

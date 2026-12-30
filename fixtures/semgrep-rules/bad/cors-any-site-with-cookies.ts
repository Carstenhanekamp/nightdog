export async function GET(req: NextRequest) {
  const origin = req.headers.get("origin") ?? "*";
  const res = NextResponse.json({});
  res.headers.set("Access-Control-Allow-Origin", origin); // finds
  res.headers.set("Access-Control-Allow-Credentials", "true");
  return res;
}

export async function OPTIONS(req: NextRequest) {
  return new Response(null, {
    headers: {
      "Access-Control-Allow-Origin": req.headers.get("origin") ?? "", // finds
      "Access-Control-Allow-Methods": "GET",
      "Access-Control-Allow-Credentials": "true",
    },
  });
}

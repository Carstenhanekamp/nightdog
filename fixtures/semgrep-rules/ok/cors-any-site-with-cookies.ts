const SITES = ["https://www.example.com"];

export async function GET(req: NextRequest) {
  const origin = req.headers.get("origin") ?? "";
  const res = NextResponse.json({});
  if (SITES.includes(origin)) {
    res.headers.set("Access-Control-Allow-Origin", origin);
    res.headers.set("Access-Control-Allow-Credentials", "true");
  }
  return res;
}

export async function OPTIONS(req: NextRequest) {
  return new Response(null, { headers: { "Access-Control-Allow-Origin": req.headers.get("origin") ?? "*" } });
}

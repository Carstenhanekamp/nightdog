import { onlyStaff } from "@/lib/guard";
import { supabaseAdmin } from "@/lib/supabase";

export async function GET() {
  return Response.json((await supabaseAdmin.from("orders").select("*")).data);
}

export async function POST(request: Request) {
  await onlyStaff();
  return Response.json((await supabaseAdmin.from("orders").insert(await request.json())).data);
}

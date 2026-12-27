import bcrypt from "bcryptjs";
import { supabaseAdmin } from "@/lib/supabase";

export async function POST(request: Request) {
  const { email, password } = await request.json();
  const { data } = await supabaseAdmin.from("staff").select("hash").eq("email", email).single();
  if (!data || !(await bcrypt.compare(password, data.hash))) return Response.json({ error: "Wrong name or password" }, { status: 401 });
  return Response.json({ ok: true });
}

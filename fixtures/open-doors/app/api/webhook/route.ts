import { supabaseAdmin } from "@/lib/supabase";
import { isReal } from "@/lib/provider";

export async function POST(request: Request) {
  const event = isReal(await request.text(), request.headers.get("x-provider-signature"));
  await supabaseAdmin.from("orders").update({ paid: true }).eq("id", event.order);
  return new Response();
}

import { supabaseAdmin } from "@/lib/supabase";

// Who has the link may do it.
export async function GET(request: Request) {
  await supabaseAdmin.from("subscribers").delete().eq("unsubscribe_token", new URL(request.url).searchParams.get("t"));
  return new Response("Done");
}

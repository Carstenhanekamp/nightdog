import { supabaseAdmin } from "@/lib/supabase";

export async function GET(request: Request) {
  if (new URL(request.url).searchParams.get("key") !== process.env.CRON_KEY) return new Response("No", { status: 404 });
  await supabaseAdmin.from("orders").delete().eq("status", "old");
  return new Response();
}

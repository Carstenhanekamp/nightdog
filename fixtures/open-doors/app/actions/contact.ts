"use server";

import { supabaseAdmin } from "@/lib/supabase";

// A form: it makes a row and then marks that row.
export async function sendMessage(form: FormData) {
  const { data } = await supabaseAdmin.from("messages").insert({ text: form.get("text") }).select().single();
  await supabaseAdmin.from("messages").update({ mailed: true }).eq("id", data!.id);
}

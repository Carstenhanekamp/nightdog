import { supabaseAdmin } from "./supabase";

export async function removeOrder(id: string) {
  await supabaseAdmin.from("orders").delete().eq("id", id);
}

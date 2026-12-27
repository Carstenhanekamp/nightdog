"use server";

import { supabaseAdmin } from "@/lib/supabase";
import { onlyStaff } from "@/lib/guard";

export async function cancelOrder(form: FormData) {
  const id = form.get("id") as string;
  await supabaseAdmin.from("orders").update({ status: "cancelled" }).eq("id", id);
}

export async function shipOrder(id: string) {
  await onlyStaff();
  await supabaseAdmin.from("orders").update({ status: "sent" }).eq("id", id);
}

import { redirect } from "next/navigation";
import { asVisitor } from "./supabase";

export async function onlyStaff() {
  const { data } = await (await asVisitor()).auth.getUser();
  if (data.user?.role !== "staff") redirect("/login");
}

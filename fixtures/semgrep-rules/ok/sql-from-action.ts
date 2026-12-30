"use server";
import { db } from "@/lib/db";

export async function report({ since }: { since: Date }) {
  return db.all("SELECT * FROM plants WHERE planted > ?", [since]);
}

export const remove = async (id: number) => {
  await db.run(`DELETE FROM plants WHERE id = ${Number(id)}`);
};

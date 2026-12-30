"use server";
import { db } from "@/lib/db";

export async function report({ table, since }: { table: string; since: Date }) {
  return db.all(`SELECT * FROM ${table}`); // finds: sql-from-request
}

export const remove = async (id: number) => {
  await db.run(`DELETE FROM plants WHERE id = ${id}`); // finds: sql-from-request
};

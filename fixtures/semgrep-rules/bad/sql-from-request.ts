import { db, pool, prisma, sql, knex } from "@/lib/db";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { searchParams } = new URL(req.url);
  const sort = searchParams.get("sort") ?? "name";
  await prisma.$queryRawUnsafe(`SELECT * FROM plants WHERE id = '${id}'`); // finds
  await pool.query("SELECT * FROM plants ORDER BY " + sort); // finds
  await db.execute(sql.raw(`SELECT * FROM plants ORDER BY ${sort}`)); // finds
  const term = req.nextUrl.searchParams.get("q")?.trim();
  const query = `SELECT * FROM plants WHERE name LIKE '%${term}%'`;
  await pool.query(query); // finds
  await sqlite.exec("DELETE FROM plants WHERE name = '" + term + "'"); // finds
  return Response.json(await knex("plants").orderByRaw(`${sort} desc`)); // finds
}

export const POST = withLogging(async (request) => {
  const { name } = plantSchema.parse(await request.json());
  return Response.json(await pool.query(`INSERT INTO plants (name) VALUES ('${name}')`)); // finds
});

export default async function handler(req, res) {
  res.json(await db.query(`DELETE FROM plants WHERE id = ${req.query.id}`)); // finds
}

export async function DELETE(req: Request) {
  const session = (await cookies()).get("visit")?.value;
  await prisma.$executeRawUnsafe(`DELETE FROM visits WHERE id = '${session}'`); // finds
}

export async function rename(formData: FormData) {
  "use server";
  await pool.query(`UPDATE plants SET name = '${formData.get("name")}'`); // finds
}

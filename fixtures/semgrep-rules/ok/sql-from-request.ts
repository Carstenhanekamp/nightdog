import { db, pool, prisma, sql, knex } from "@/lib/db";

const COLUMNS = ["name", "height"];
const ORDER = { up: "asc", down: "desc" };
const Sort = z.enum(["name", "height"]);

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { searchParams } = new URL(req.url);
  await prisma.$queryRaw`SELECT * FROM plants WHERE id = ${id}`;
  await db.execute(sql`SELECT * FROM plants WHERE id = ${id}`);
  await pool.query("SELECT * FROM plants WHERE id = $1", [id]);
  await pool.query({ text: "SELECT * FROM plants WHERE id = $1", values: [id] });
  const limit = Number(searchParams.get("limit"));
  await pool.query(`SELECT * FROM plants LIMIT ${limit}`);
  await pool.query(`SELECT * FROM plants ORDER BY height ${ORDER[searchParams.get("order")]}`);
  await pool.query(`SELECT * FROM plants ORDER BY ${Sort.parse(searchParams.get("sort"))}`);
  await pool.query(`SELECT * FROM plants ORDER BY ${z.enum(["name", "height"]).parse(searchParams.get("sort"))}`);
  const column = searchParams.get("column");
  if (!COLUMNS.includes(column)) return new Response(null, { status: 400 });
  const plant = await db.plants.findFirst({ where: { id } });
  await pool.query(`SELECT * FROM ${plant.table}`);
  return Response.json(await knex("plants").orderByRaw(`${column} desc`));
}

export async function search(term: string) {
  "use server";
  return client.query({ query: SEARCH, variables: { term } });
}

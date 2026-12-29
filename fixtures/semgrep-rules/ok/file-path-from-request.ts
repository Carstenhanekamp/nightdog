import fs from "node:fs";
import path from "node:path";
import { readFile, writeFile } from "node:fs/promises";

const FOLDER = path.resolve("uploads");

export async function GET(req: NextRequest, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  await readFile(path.join(FOLDER, path.basename(name)));
  const file = path.resolve(FOLDER, name);
  if (!file.startsWith(FOLDER + path.sep)) return new Response(null, { status: 404 });
  return new Response(fs.createReadStream(file));
}

export async function POST(req: NextRequest) {
  const upload = (await req.formData()).get("file") as File;
  await writeFile(path.join("uploads", crypto.randomUUID()), Buffer.from(await upload.arrayBuffer()));
}

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params; // stays encoded in a page
  return fs.readFileSync(path.join("posts", `${slug}.md`), "utf8");
}

export async function PUT(req: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  const [, extension] = /^[0-9a-f-]{36}\.(\w+)$/.exec(file) ?? [];
  return extension ? new Response(await readFile(path.join(FOLDER, file))) : new Response(null, { status: 404 });
}

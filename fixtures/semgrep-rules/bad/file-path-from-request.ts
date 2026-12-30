import fs from "node:fs";
import path from "node:path";
import { readFile, writeFile } from "node:fs/promises";

export async function GET(req: NextRequest, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  const file = path.join(process.cwd(), "uploads", name);
  if (req.nextUrl.searchParams.get("raw")) return new Response(fs.createReadStream(file)); // finds
  return new Response(await readFile(`./uploads/${name}`)); // finds
}

export async function POST(req: NextRequest) {
  const upload = (await req.formData()).get("file") as File;
  const target = path.join("uploads", `${Date.now()}-${upload.name}`);
  await writeFile(target, Buffer.from(await upload.arrayBuffer())); // finds
}

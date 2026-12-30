import { exec, execFile, spawn } from "node:child_process";

const SIZES = { small: "100", large: "900" };

export async function POST(req: Request) {
  const { host, size } = await req.json();
  execFile("ping", ["-c", "1", host]);
  spawn("ping", ["-c", "1", host]);
  exec(`convert in.png -resize ${SIZES[size]} out.png`);
  exec(`convert in.png -resize ${parseInt(size, 10)} out.png`);
  if (!/^[a-z.]+$/.test(host)) return;
  exec(`ping -c 1 ${host}`);
  return Response.json(/ping/.exec(host));
}

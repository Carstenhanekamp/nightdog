import { exec, execSync, spawn } from "node:child_process";

export async function POST(req: Request) {
  const { host, file } = await req.json();
  exec(`ping -c 1 ${host}`, () => {}); // finds
  execSync("convert " + file + " out.png"); // finds
  await promisify(exec)(`file ${file}`); // finds
  spawn("convert", [file, "out.png"], { shell: true }); // finds
}

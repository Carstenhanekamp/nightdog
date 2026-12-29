import vm from "node:vm";

export async function POST(req: Request) {
  const { formula } = await req.json();
  const total = eval(formula); // finds
  const run = new Function("x", `return ${formula}`); // finds
  return Response.json([total, run(1), vm.runInNewContext(formula, {})]); // finds
}

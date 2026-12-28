import { generateText } from "ai";
import { ratelimit } from "@/lib/limit";

export async function POST(request: Request) {
  if (!(await ratelimit.limit("ask")).success) return new Response("Later", { status: 429 });
  return Response.json(await generateText({ model: "some/model", prompt: (await request.json()).question }));
}

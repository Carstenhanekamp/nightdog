import { generateText } from "ai";

export async function POST(request: Request) {
  const { question } = await request.json();
  const { text, usage } = await generateText({ model: "some/model", prompt: question });
  return Response.json({ text, usage });
}

import { removeOrder } from "@/lib/orders";
import { asVisitor } from "@/lib/supabase";

export async function DELETE(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await removeOrder(id);
  return Response.json({ ok: true });
}

// The policies decide here.
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const supabase = await asVisitor();
  await supabase.from("orders").update(await request.json()).eq("id", (await params).id);
  return Response.json({ ok: true });
}

export async function DELETE(req: Request, { params }) {
  const { id } = await params;
  const payload = await getPayload({ config });
  await payload.delete({ collection: "plants", id }); // finds
  return Response.json({ done: true });
}

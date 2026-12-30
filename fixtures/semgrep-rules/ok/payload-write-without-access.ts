export async function DELETE(req: Request, { params }) {
  const { id } = await params;
  const payload = await getPayload({ config });
  const { user } = await payload.auth({ headers: req.headers });
  await payload.delete({ collection: "plants", id });
}

export async function PATCH(req: Request, { params }) {
  const { id } = await params;
  await payload.update({ collection: "plants", id, data: { seen: true }, overrideAccess: false });
  await payload.findByID({ collection: "plants", id });
}

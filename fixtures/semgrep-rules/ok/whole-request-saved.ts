export async function PATCH(req: Request, { params }) {
  const { id } = await params;
  const body = await req.json();
  const { name, city } = body;
  await prisma.member.update({ where: { id }, data: { name, city: body.city } });
  const values = { name: body.name, city };
  await prisma.member.update({ where: { id }, data: values });
  await prisma.member.update({ where: { id }, data: { ...values, updatedAt: new Date() } });
  const changes: Partial<Member> = {};
  if (body.name) changes.name = body.name;
  await prisma.member.update({ where: { id }, data: changes });
  await supabase.from("members").insert({ name, city });
  await prisma.member.create({ data: memberSchema.parse(body) });
  const checked = memberSchema.safeParse(body);
  await db.insert(members).values(checked.data);
  await prisma.member.update({ where: { id }, data: { ...(name !== undefined && { name }), ...(body.city && { city: body.city }) } });
}

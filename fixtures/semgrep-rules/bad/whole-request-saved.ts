export async function PATCH(req: Request, { params }) {
  const { id } = await params;
  const body = await req.json();
  await prisma.member.update({ where: { id }, data: body }); // finds
  await prisma.member.update({ where: { id }, data: { ...body, updatedAt: new Date() } }); // finds
  await supabase.from("members").insert(body); // finds
  await db.update(members).set(body).where(eq(members.id, id)); // finds
  const { password, ...rest } = body;
  await Member.findByIdAndUpdate(id, rest); // finds
}

export async function saveProfile(id: string, values: Profile) {
  "use server";
  await prisma.member.update({ where: { id }, data: values }); // finds
}

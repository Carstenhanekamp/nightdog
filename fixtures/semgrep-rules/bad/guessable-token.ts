export async function invite(email: string) {
  const token = Math.random().toString(36).slice(2); // finds
  await prisma.invite.create({ data: { email, resetCode: String(Math.floor(Math.random() * 900000)) } }); // finds
  return token;
}
export function generateOtp() { // finds
  return Math.floor(100000 + Math.random() * 900000).toString();
}

import crypto from "node:crypto";
import bcrypt from "bcryptjs";

export const hash = (password: string) => bcrypt.hash(password, 12);
export const etag = (body: string) => crypto.createHash("sha256").update(body).digest("hex");
export const hashToken = (token: string) => crypto.createHash("sha256").update(token).digest("hex");
export async function isLeaked(password: string) {
  const sha1 = crypto.createHash("sha1").update(password).digest("hex");
  const answer = await fetch(`https://api.pwnedpasswords.com/range/${sha1.slice(0, 5)}`);
  return (await answer.text()).includes(sha1.slice(5));
}

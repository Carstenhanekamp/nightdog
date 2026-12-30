import crypto, { createHash } from "node:crypto";

export const hash = (password: string) => crypto.createHash("sha256").update(password).digest("hex"); // finds
export const salted = (user, salt: string) => createHash("md5").update(user.password + salt).digest("hex"); // finds

export const secret = new TextEncoder().encode(process.env.JWT_SECRET || "change-me"); // finds
export const key = process.env.SESSION_SECRET ?? "development"; // finds

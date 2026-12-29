if (!process.env.JWT_SECRET) throw new Error("JWT_SECRET is missing");
export const secret = new TextEncoder().encode(process.env.JWT_SECRET);
export const optional = process.env.CRON_SECRET || "";
export const url = process.env.SITE_URL || "http://localhost:3000";

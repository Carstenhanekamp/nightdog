export const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } }); // finds
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0"; // finds

export const read = (token: string) => jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
export const make = (id: string) => jwt.sign({ id }, process.env.JWT_SECRET, { algorithm: "HS256", expiresIn: "1h" });

export const read = (token: string) => jwt.verify(token, "", { algorithms: ["HS256", "none"] }); // finds
export const make = (id: string) => jwt.sign({ id }, "", { algorithm: "none" }); // finds

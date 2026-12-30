export async function POST(req: Request) {
  const { token, plant } = await req.json();
  await User.findOne({ resetToken: token }); // finds
  await Plant.find({ $where: `this.name == '${plant}'` }); // finds
}

export default async function handler(req, res) {
  res.json(await Plant.find(req.body)); // finds
}

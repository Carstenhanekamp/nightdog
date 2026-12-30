import DOMPurify from "isomorphic-dompurify";

export default async function Page({ params, searchParams }) {
  const { q } = await searchParams;
  const { slug } = await params;
  const post = await getPost(slug);
  return (
    <main>
      <h1>{q}</h1>
      <p dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(q) }} />
      <article dangerouslySetInnerHTML={{ __html: post.html }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify({ name: post.title }) }} />
    </main>
  );
}

export async function GET(req: Request) {
  const name = new URL(req.url).searchParams.get("name");
  return new Response(`Hello ${name}`, { headers: { "Content-Type": "text/plain" } });
}

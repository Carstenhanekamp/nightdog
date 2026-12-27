import { toMarkdown, type Http } from "@nightdog/adapters";
import type { Collection } from "@nightdog/protocol";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { createDraft } from "./blog.ts";
import { cleanValue, contentDraftAnswer, formatDoc, readContent, readRecord, saveRecord } from "./content.ts";
import { editable } from "./contentFields.ts";

// Plan 0080: a post is a record of Content, with everything the Blog screen could do.
const fixture = (name: string) => JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "..", "fixtures", "payload", name), "utf8"));
const posts: Collection = {
  slug: "posts",
  file: "collections/Posts.ts",
  drafts: true,
  fields: [
    { name: "title", type: "text", required: true },
    { name: "slug", type: "text" },
    { name: "excerpt", type: "textarea" },
    { name: "content", type: "richText" },
    { name: "tags", type: "text", list: true },
    { name: "topics", type: "select", list: true, options: ["nieuws", "gids"] },
  ],
};
const collections: Collection[] = [{ slug: "users", file: "collections/Users.ts", auth: true, fields: [{ name: "email", type: "email" }] }, posts, { slug: "media", file: "collections/Media.ts", fields: [{ name: "alt", type: "text" }] }];
const secret = { email: "jij@example.com", password: "goed" };

function setup(more: object = {}) {
  const root = mkdtempSync(join(tmpdir(), "nightdog-content-blog-"));
  writeFileSync(join(root, "package.json"), JSON.stringify({ scripts: { dev: "next dev -p 3005" } }));
  const writes: { method: string; url: string; body: any }[] = [];
  let post: any = { ...fixture("post.json"), _status: "published", tags: ["portaal"], topics: ["oud"], ...more };
  const http: Http = async (url, init) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const json = (status: number, value: unknown) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
    const path = new URL(url).pathname;
    if (path === "/api/access") return json(200, fixture("access.json"));
    if (path === "/api/users/login") return json(200, { token: "jwt" });
    if (init?.method === "PATCH" || init?.method === "POST") writes.push({ method: init.method, url, body });
    if (path === "/api/posts/12" && init?.method === "PATCH") return json(200, { doc: (post = { ...post, ...body, updatedAt: "2026-12-14T10:00:00.000Z" }) });
    if (path === "/api/posts/12") return json(200, post);
    if (path === "/api/posts" && init?.method === "POST") return json(201, { doc: { id: 13, ...body, updatedAt: "2026-12-14T09:00:00.000Z" } });
    return json(200, { docs: path === "/api/posts" ? [post] : [], totalDocs: 1, totalPages: 1, page: 1 });
  };
  const save = (values: Record<string, unknown>, change: object = {}) => saveRecord(root, collections, "local", { collection: "posts", id: "12", values, base: post.updatedAt, ...change }, secret, http);
  return { root, http, writes, save, now: () => post };
}

it("marks only the posts collection, with the fields of the writing view", async () => {
  const { root, http } = setup();
  const content = await readContent(root, collections, "local", secret, http);
  const found = content.state === "ready" ? content.collections : [];
  expect(found.filter((c) => c.blog).map((c) => c.slug)).toEqual(["posts"]);
  expect(found.find((c) => c.blog)!.blog).toMatchObject({ title: "title", slug: "slug", excerpt: "excerpt", body: "content", extras: [{ name: "tags", role: "tags" }] });
});

it("saves a published post as a draft version, and leaves the live one alone", async () => {
  const { save, writes } = setup();
  const saved = await save({ title: "Nieuwe titel" }, { asDraft: true });
  expect(saved._status).toBe("draft");
  expect(writes).toEqual([{ method: "PATCH", url: expect.stringContaining("draft=true"), body: { title: "Nieuwe titel", _status: "draft" } }]);
  await expect(save({ title: "x" }, { asDraft: true, base: "2020-01-01T00:00:00.000Z" })).rejects.toThrow("has changed in the meantime");
  expect(writes).toHaveLength(1);
  await save({ title: "Live" }, { publish: "publish" });
  expect(writes[1]).toMatchObject({ url: expect.stringContaining("draft=false"), body: { title: "Live", _status: "published" } });
});

it("sends an unedited text back as it was, never as a change", async () => {
  const { save, writes, now } = setup();
  await save({ content: toMarkdown(now().content).markdown, title: now().title }, { asDraft: true });
  expect(writes).toEqual([]);
});

it("saves the SEO plugin's description, though the collection file has no such field, and keeps the rest of meta", async () => {
  const { root, http, save, writes } = setup({ meta: { title: "SEO-titel", description: "Oud", image: 5 } });
  const doc = await readRecord(root, collections, "local", { collection: "posts", id: "12" }, secret, http);
  expect(doc.meta).toEqual({ description: "Oud" }); // nothing else the index does not know leaves the sidecar
  expect(formatDoc({ ...posts, label: "Posts", singular: "Post", title: "title", columns: [] }, doc)).not.toContain("meta"); // nightdog_content answers as before
  await save({ meta: { description: "Nieuw", image: 9 } }, { asDraft: true });
  expect(writes[0].body.meta).toEqual({ title: "SEO-titel", description: "Nieuw", image: 5 });
  // A post without meta: no such field, so nothing to save there.
  await expect(setup({ meta: undefined }).save({ meta: { description: "x" } }, { asDraft: true })).rejects.toThrow("cannot be edited here");
});

it("edits tags and a select with several values, and never blocks a save on an old option", async () => {
  const [tags, topics] = [posts.fields[4], posts.fields[5]];
  expect([tags, topics, { ...topics, options: undefined }, { name: "n", type: "number", list: true }].map(editable)).toEqual([true, true, false, false]);
  const { save, writes } = setup();
  await save({ tags: ["portaal", " facturen "], topics: ["oud"] }, { asDraft: true });
  expect(writes[0].body).toEqual({ tags: ["portaal", "facturen"], _status: "draft" });
  await save({ topics: ["nieuws", "gids"] }, { asDraft: true });
  expect(writes[1].body.topics).toEqual(["nieuws", "gids"]);
  for (const bad of ["nieuws", ["anders"], [1], [""], Array(51).fill("nieuws")]) expect(() => cleanValue(topics, bad, ["oud"])).toThrow("not a valid value");
  expect(() => cleanValue(tags, ["x".repeat(101)])).toThrow("not a valid value");
});

it("still keeps fields with several values away from nightdog_content_draft", async () => {
  const { root, http, now, writes } = setup();
  expect(await contentDraftAnswer(root, collections, { collection: "posts", id: "12", base: now().updatedAt, values: { tags: ["x"] } }, secret, http)).toContain("tags: only text");
  expect(writes).toEqual([]);
});

it("starts an empty post as a draft with only its title and address", async () => {
  const { root, http, writes } = setup();
  const made = await createDraft(root, collections, { template: "", empty: true, title: "Mijn eerste post" }, secret, http);
  expect(writes[0].body).toEqual({ title: "Mijn eerste post", slug: "mijn-eerste-post", _status: "draft" });
  expect(made.fields.body).toBe("");
  await expect(createDraft(root, collections, { template: "", empty: true, title: " " }, secret, http)).rejects.toThrow("title of its own");
});

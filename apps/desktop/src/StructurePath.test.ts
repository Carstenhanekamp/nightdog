import type { PathEdge, Structure, StructureRoute } from "@nightdog/protocol";
import { expect, it } from "vitest";
import { legendOf, lightTo, nodeSentence, routeSentence, type GraphData } from "./StructurePath.tsx";

const edge = (from: string, to: string, crosses = false): PathEdge => ({ from, to, crosses });

it("lights every line on a route from the page to the target, not only the listed paths", () => {
  // fixtures/data-paths /many: seven components and the page's own helper reach products; the hop list stops at 6.
  const parts = ["P1", "P2", "P3", "P4", "P5", "P6", "P7"].map((p) => `c:components/many/${p}.tsx#${p}`);
  const edges = [...parts.flatMap((c) => [edge("page:/many", c), edge(c, "col:products")]), edge("page:/many", "col:products"), edge("page:/many", "c:components/Header.tsx#Header")];
  const lit = lightTo(edges, "page:/many", "col:products");
  expect(lit.edges).toEqual(new Set([...parts.flatMap((c) => [`page:/many>${c}`, `${c}>col:products`]), "page:/many>col:products"]));
  expect(lit.nodes.has("c:components/Header.tsx#Header")).toBe(false); // reaches no data
});

it("lights through an API route and leaves lines to other targets dark", () => {
  const edges = [
    edge("page:/shop", "c:components/Order.tsx#Order"),
    edge("c:components/Order.tsx#Order", "api:/api/orders", true),
    edge("api:/api/orders", "col:orders"),
    edge("page:/shop", "c:components/Cart.tsx#Cart"),
    edge("c:components/Cart.tsx#Cart", "col:carts"),
  ];
  expect(lightTo(edges, "page:/shop", "col:orders").edges).toEqual(new Set(["page:/shop>c:components/Order.tsx#Order", "c:components/Order.tsx#Order>api:/api/orders", "api:/api/orders>col:orders"]));
  expect(lightTo(edges, "page:/shop", "col:missing").edges.size).toBe(0);
});

const page = (components: number) => ({ kind: "page", path: "/journal", components: Array.from({ length: components }, (_, i) => `C${i}`) }) as unknown as StructureRoute;
const graph = (collections: string[], apis: string[] = [], gaps = 0) => ({ edges: [], reaches: { apis, collections }, gaps: Array.from({ length: gaps }, () => ({ kind: "fetch-url" })) }) as unknown as GraphData;

it("says in one sentence what a page or API route shows and uses", () => {
  expect(routeSentence(page(0), graph([]))).toBe("Shows no components and uses no collections or API routes.");
  expect(routeSentence(page(1), graph(["posts"]))).toBe("Shows 1 component and uses posts.");
  expect(routeSentence(page(4), graph(["posts", "site-settings"], ["/api/search"]))).toBe("Shows 4 components and uses posts, site-settings and /api/search.");
  expect(routeSentence(page(4), graph(["a", "b", "c", "d", "e"]))).toBe("Shows 4 components and uses a, b, c and 2 more.");
  expect(routeSentence({ kind: "api", path: "/api/orders", methods: ["GET", "POST"] } as unknown as StructureRoute, graph(["orders"]))).toBe("Answers GET and POST and uses orders.");
});

it("never claims to be complete when something was not traced, or while the graph loads", () => {
  expect(routeSentence(page(4), graph(["posts"], [], 1))).toBe("Shows 4 components and uses at least posts.");
  expect(routeSentence(page(4), graph([], [], 1))).toBe("Shows 4 components; what data it uses could not be fully traced.");
  expect(routeSentence(page(4))).toBe("Shows 4 components.");
});

it("says what a selected component, collection or API route is", () => {
  const s = {
    routes: [{ kind: "api", path: "/api/orders", methods: [] }],
    components: [
      { file: "a.tsx", name: "A", client: true, usedIn: ["/", "/blog"] },
      { file: "b.tsx", name: "B", client: false, usedIn: [] },
    ],
    collections: [{ slug: "posts", fields: [{}] }],
  } as unknown as Structure;
  expect(nodeSentence(s, "c:a.tsx#A")).toBe("Used on 2 pages and runs in the browser.");
  expect(nodeSentence(s, "c:b.tsx#B")).toBe("Not used on a page directly.");
  expect(nodeSentence(s, "col:posts")).toBe("Holds 1 field in Payload.");
  expect(nodeSentence(s, "col:gone")).toBe("Used in the code, but its Payload config was not found.");
  expect(nodeSentence(s, "api:/api/orders")).toBe("Answers requests.");
});

it("lists only the kinds of lines that are drawn", () => {
  const labels = (edges: PathEdge[], dark: string[], path = false) => legendOf(edges, (e) => dark.includes(e.to), path).map((x) => x.label);
  expect(labels([], [])).toEqual([]);
  expect(labels([edge("a", "b")], [])).toEqual(["Uses"]);
  expect(labels([edge("a", "b"), edge("b", "c", true)], ["b"])).toEqual(["Browser to server", "Linked to the selection"]);
  expect(labels([edge("a", "b"), edge("b", "c", true), edge("a", "d")], ["b", "c"], true)).toEqual(["Uses", "Browser to server", "Path to the selection"]);
});

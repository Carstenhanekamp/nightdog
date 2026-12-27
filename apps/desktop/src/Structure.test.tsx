import type { Project, StructureRoute } from "@nightdog/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { shownRoute, StructurePage, touched } from "./Structure.tsx";

const route = (kind: string, path: string) => ({ kind, path, file: "", layouts: [], components: [], apis: [], collections: [], client: false }) as unknown as StructureRoute;

it("marks a route changed through its file, a layout or a component", () => {
  const r = { ...route("page", "/blog"), file: "app/blog/page.tsx", layouts: ["app/layout.tsx"], components: ["components/Card.tsx#Card"] };
  expect(touched(r, new Set(["app/blog/page.tsx"]))).toBe(true);
  expect(touched(r, new Set(["app/layout.tsx"]))).toBe(true);
  expect(touched(r, new Set(["components/Card.tsx"]))).toBe(true);
  expect(touched(r, new Set(["components/Other.tsx"]))).toBe(false);
});

it("opens on the map, and on the page when another screen links to one", () => {
  const routes = [route("page", "/blog"), route("page", "/"), route("api", "/api/orders")];
  expect(shownRoute(routes, undefined)).toBeUndefined();
  expect(shownRoute(routes, "page:/blog")).toBe(routes[0]);
  expect(shownRoute(routes, "api:/api/orders")).toBe(routes[2]);
  expect(shownRoute(routes, "page:/gone")).toBe(routes[1]);

  const crumbs = (focus?: { route: string; component: string }) => /<nav.*?<\/nav>/.exec(renderToStaticMarkup(<StructurePage project={{ name: "shop", path: "/shop" } as Project} index={undefined} focus={focus} />))![0];
  expect(crumbs()).not.toContain("<button"); // the map: nothing to go back to
  expect(crumbs({ route: "/blog", component: "components/Card.tsx#Card" })).toMatch(/<button[^>]*>Structure<\/button>/);
});

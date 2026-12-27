import { formatPath } from "@nightdog/core/paths";
import type { DataPath, IndexStatus, PathEdge, Project, Structure, StructureComponent, StructureMap, StructureRoute } from "@nightdog/protocol";
import { Button, Panel, PanelSkeleton, PanelState, TopBar } from "@nightdog/ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { openFile } from "./editor.ts";
import { call } from "./sidecar.ts";
import { COLS, edgeStroke, Legend, legendOf, lightTo, LitPaths, NodeButton, nodeSentence, NotTraced, routeSentence, useGraph, usePaths, WhereUsed, type GraphData, type Loaded, useLoad } from "./StructurePath.tsx";
import { MapView, mapPrompt } from "./StructureMap.tsx";

type Load = { state: "loading" } | { state: "ready"; structure: Structure } | { state: "error"; message: string };

const count = (n: number, one: string, many: string) => `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;
const routeKey = (r: StructureRoute) => `${r.kind}:${r.path}`;
const counts = (components: number, apis: number | undefined, collections: { global?: boolean }[]) => {
  const globals = collections.filter((c) => c.global).length;
  return [
    count(components, "component", "components"),
    ...(apis === undefined ? [] : [count(apis, "API route", "API routes")]),
    count(collections.length - globals, "Payload collection", "Payload collections"),
    ...(globals ? [count(globals, "Payload global", "Payload globals")] : []),
  ].join(" · ");
};
const listed = (s: Structure) => s.routes.filter((r) => r.kind !== "layout");
// Alleen gewijzigd: the route's own file, a layout around it or a component it imports changed.
export const touched = (r: StructureRoute, changed: Set<string>) => [r.file, ...r.layouts, ...r.components.map((k) => k.split("#")[0])].some((f) => changed.has(f));

// The route shown: none is the map of the whole app. A route that is gone or filtered out falls back to the home page.
export const shownRoute = (routes: StructureRoute[], route: string | undefined) =>
  route ? (routes.find((r) => routeKey(r) === route) ?? routes.find((r) => r.path === "/" && r.kind === "page") ?? routes[0]) : undefined;

// Structuur board: the map of the whole app, and one click deeper a page: routes, its graph, and details of the
// selected node (decision 0121).
export function StructurePage({ project, index, focus }: { project: Project; index: IndexStatus | undefined; focus?: { route: string; component: string } }) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [route, setRoute] = useState(focus && `page:${focus.route}`); // none: the map
  const [node, setNode] = useState(focus && `c:${focus.component}`);
  const [mapNode, setMapNode] = useState<string>(); // the node selected on the map
  const [mapTries, setMapTries] = useState(0);
  const [copied, setCopied] = useState<"top" | "details">();
  const [changed, setChanged] = useState<Set<string>>(); // set while Alleen gewijzigd is on
  const toggleChanged = () =>
    changed ? setChanged(undefined) : call<string[]>("structure.changed").then((files) => setChanged(new Set(files)), (e) => setLoad({ state: "error", message: (e as Error).message }));

  async function fetchStructure() {
    try {
      const structure = await call<Structure | null>("structure.get");
      if (!structure) return;
      setLoad({ state: "ready", structure });
      // Componenten counts use through any chain of imports, the graph only direct ones: open a page that shows the component.
      const direct = focus && structure.components.find((c) => `${c.file}#${c.name}` === focus.component)?.usedIn;
      if (focus && direct?.length && !direct.includes(focus.route)) setRoute((r) => (r === `page:${focus.route}` ? `page:${direct[0]}` : r));
      // Reached only through another component: the graph has no node for it, so show the page itself.
      if (focus && !direct?.length) setNode((n) => (n === `c:${focus.component}` ? undefined : n));
    } catch (error) {
      setLoad({ state: "error", message: (error as Error).message });
    }
  }

  // Again after every index update, so a saved file shows up by itself.
  useEffect(() => {
    if (index?.state === "ready") (fetchStructure(), changed && call<string[]>("structure.changed").then((files) => setChanged(new Set(files)), console.error));
    if (index?.state === "error") setLoad({ state: "error", message: index.message });
  }, [index]);

  const structure = load.state === "ready" ? load.structure : undefined;
  const all = structure ? listed(structure) : [];
  const routes = changed ? all.filter((r) => touched(r, changed)) : all;
  const selected = shownRoute(routes, route);
  const graph = useGraph(structure, selected);
  const graphData = graph?.state === "ready" ? graph.data : undefined;
  // A node the graph no longer draws (renamed or deleted after a save, or no longer reached) falls back to the route.
  const drawn = new Set(structure && selected ? graphOf(structure, selected, graphData).nodes.map((n) => n.key) : []);
  const current = node && drawn.has(node) ? node : selected && routeKey(selected);
  const pages = all.filter((r) => r.kind === "page").length;
  const { lit, used, target } = usePaths(structure, selected, current);
  const litPaths = lit?.state === "ready" ? lit.data : undefined;
  // Plan 0067, part B: the map, asked again after every index update while it is open.
  const map = useLoad<StructureMap>(!route && structure ? `map:${mapTries}` : undefined, () => call("structure.map"), structure);
  const mapData = map?.state === "ready" ? map.data : undefined;

  const ask = (where: "top" | "details") =>
    navigator.clipboard
      .writeText(!route ? mapPrompt(project.name, mapData!, structure!, where === "details" ? mapNode : undefined) : promptFor(project.name, describe(structure!, selected!, current!, litPaths)))
      .then(() => (setCopied(where), setTimeout(() => setCopied(undefined), 1500)), console.error);

  const select = (r: StructureRoute) => {
    setRoute(routeKey(r));
    setNode(undefined);
  };
  // Where used: that page (or API route) with the same node selected, so the path from it lights up.
  const choose = (path: string) => {
    const r = all.find((x) => x.kind === "page" && x.path === path) ?? all.find((x) => x.kind === "api" && x.path === path);
    if (!r) return;
    if (changed && !touched(r, changed)) setChanged(undefined);
    setRoute(routeKey(r));
  };
  const open = (file: string, line?: number) => void openFile(project.path, file, line).catch(console.error);
  // From the map to a page (or API route) and back. The pressed button is gone then, so the keyboard goes on from the
  // route in the list, or from the node on the map.
  const moved = useRef(false);
  const openPage = (path: string) => {
    moved.current = true;
    choose(path);
    setNode(undefined);
  };
  const openMap = () => {
    moved.current = true;
    setRoute(undefined);
  };
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    const frame = requestAnimationFrame(() => document.querySelector<HTMLElement>(route ? 'nav[aria-label="Routes"] [aria-current]' : '[data-node][aria-pressed="true"]')?.focus());
    return () => cancelAnimationFrame(frame);
  }, [!route]);

  const shown = (kind: string) => [...drawn].filter((k) => k.startsWith(kind) && k !== routeKey(selected!)).map((k) => k.slice(kind.length));
  const detail = selected
    ? counts(shown("c:").length, selected.kind === "page" ? shown("api:").length : undefined, shown("col:").map((slug) => structure!.collections.find((c) => c.slug === slug) ?? {}))
    : structure && !route && `${count(pages, "route", "routes")} · ${counts(structure.components.length, all.length - pages, structure.collections)}`;

  return (
    <>
      <TopBar
        crumbs={route ? [project.name, { label: "Structure", onPress: openMap }, ...(selected ? [selected.path] : [])] : [project.name, "Structure"]}
        detail={detail || undefined}
      >
        {all.length > 0 && route && (
          <Button aria-pressed={!!changed} className={changed ? "bg-surface" : ""} onPress={toggleChanged}>
            Changed only
          </Button>
        )}
        {(!route ? !!(mapData?.sections.length || mapData?.apis.length) : selected) && (
          <Button variant="primary" onPress={() => ask("top")}>
            {copied === "top" ? "Copied" : "Copy prompt"}
          </Button>
        )}
      </TopBar>

      {!route && all.length ? (
        <MapView
          structure={structure!}
          map={map}
          selected={mapNode}
          copied={copied === "details"}
          onSelect={setMapNode}
          onOpenPage={openPage}
          onOpen={open}
          onAsk={() => ask("details")}
          onRetry={() => setMapTries((n) => n + 1)}
        />
      ) : !selected ? (
        <Panel title="Structure">
          {load.state === "loading" && <PanelSkeleton />}
          {load.state === "error" && (
            <PanelState error title="Could not read the structure" text={load.message}>
              <Button onPress={fetchStructure}>Try again</Button>
            </PanelState>
          )}
          {load.state === "ready" &&
            (changed && all.length ? (
              <PanelState title="No changed routes" text="No route, layout or component changed on this branch or in your working folder.">
                <Button onPress={toggleChanged}>All routes</Button>
              </PanelState>
            ) : (
              <PanelState title="No routes found" text="Nightdog reads the Next.js app router in app/ or src/app/." />
            ))}
        </Panel>
      ) : (
        <div className="flex min-h-0 flex-1 gap-3">
          <RouteTree routes={routes} selected={selected} onSelect={select} />
          <Graph structure={structure!} route={selected} selected={current!} graph={graph} onSelect={setNode} />
          <Details structure={structure!} route={selected} selected={current!} graph={graphData} copied={copied === "details"} onAsk={() => ask("details")} onOpen={open}>
            {current === routeKey(selected) && <NotTraced graph={graph} onOpen={open} />}
            {target && lit && <LitPaths route={selected.path} target={target} lit={lit} onOpen={open} />}
            {target && used && <WhereUsed used={used} current={selected.path} onChoose={choose} />}
          </Details>
        </div>
      )}
    </>
  );
}

const card = "rounded-(--radius-md) border border-line bg-bg";
const mono = "font-(family-name:--font-mono) text-(length:--text-sm)";

function RouteTree({ routes, selected, onSelect }: { routes: StructureRoute[]; selected: StructureRoute; onSelect: (r: StructureRoute) => void }) {
  const root = routes[0].file.startsWith("src/app/") ? "src/app/" : "app/";
  const item = (r: StructureRoute, label: string, indent: number) => (
    <button
      key={routeKey(r)}
      aria-current={r === selected ? "true" : undefined}
      onClick={() => onSelect(r)}
      title={r.path}
      style={{ paddingLeft: indent }}
      className={`block w-full truncate rounded-(--radius-sm) py-1 pr-2 text-left outline-none hover:bg-surface focus-visible:ring-2 focus-visible:ring-accent-4 ${r === selected ? "bg-surface-hover font-semibold" : ""}`}
    >
      {label}
    </button>
  );
  // Nested under the pages above it, as on the board; segments without a page of their own stay in the label.
  const pagePaths = routes.filter((r) => r.kind === "page" && r.path !== "/").map((r) => r.path);
  const tree = (r: StructureRoute) => {
    const parents = pagePaths.filter((p) => r.path.startsWith(p + "/"));
    const nearest = parents.reduce((a, b) => (b.length > a.length ? b : a), "");
    return item(r, r.path.slice(nearest.length) || "/", 22 + parents.length * 14);
  };
  return (
    <nav aria-label="Routes" className={`${card} ${mono} w-52 shrink-0 overflow-y-auto px-2 py-3`}>
      <div className="px-2 pb-2 font-(family-name:--font-sans) text-fg-2">Routes</div>
      <div className="px-2 py-1 text-fg-2">{root}</div>
      {routes.filter((r) => r.kind === "page").map(tree)}
      {routes.some((r) => r.kind === "api") && <div className="px-2 pt-2.5 pb-1 text-fg-2">{root}api/</div>}
      {routes.filter((r) => r.kind === "api").map((r) => item(r, r.path.replace(/^\/api/, "") || "/", 22))}
    </nav>
  );
}

type GraphNode = {
  key: string;
  col: 0 | 1 | 2;
  label: string;
  sub: string;
  mono?: boolean;
  strong?: boolean;
};

// Decision 0008: three fixed columns. Page view: page → components → API routes and collections, with the lines
// the index finds between them (plan 0067: through layouts, helpers and deeper components).
// API view: the components that fetch it → the route → its collections.
function graphOf(s: Structure, r: StructureRoute, g?: GraphData): { nodes: GraphNode[]; edges: PathEdge[]; heads: string[] } {
  const comp = (key: string) => s.components.find((c) => `${c.file}#${c.name}` === key);
  const usedIn = (c?: StructureComponent) => (!c?.usedIn.length ? "in no page" : `used in ${count(c.usedIn.length, "page", "pages")}`);
  const compNode = (key: string): GraphNode => ({
    key: `c:${key}`,
    col: 1,
    label: comp(key)?.name ?? key,
    sub: usedIn(comp(key)),
  });
  const api = (path: string) => s.routes.find((x) => x.kind === "api" && x.path === path);
  const colNode = (slug: string): GraphNode => {
    const c = s.collections.find((x) => x.slug === slug);
    const kind = c?.global ? "global" : "collection";
    return { key: `col:${slug}`, col: 2, label: `Payload · ${slug}`, sub: c ? `${kind} · ${count(c.fields.length, "field", "fields")}` : kind };
  };
  const self: GraphNode = {
    key: routeKey(r),
    col: 0,
    label: r.path,
    mono: true,
    strong: true,
    sub: r.kind === "api" ? (r.methods ?? []).join(" · ") : `${r.file.split("/").at(-1)} · ${r.client ? "client" : "server"}`,
  };

  if (r.kind === "api") {
    const callers = s.components.filter((c) => c.apis.includes(r.path));
    return {
      heads: ["Called by", "API route", "Collections"],
      nodes: [...callers.map((c): GraphNode => ({ ...compNode(`${c.file}#${c.name}`), col: 0 })), { ...self, col: 1 }, ...r.collections.map(colNode)],
      edges: [
        ...callers.map((c) => ({ from: `c:${c.file}#${c.name}`, to: self.key, crosses: c.client })), // a client component calls it from the browser
        ...r.collections.map((slug) => ({ from: self.key, to: `col:${slug}`, crosses: false })),
      ],
    };
  }
  const apis = g?.reaches.apis ?? r.apis;
  const nodes = [
    self,
    ...r.components.map(compNode),
    ...apis.map((path): GraphNode => ({
      key: `api:${path}`,
      col: 2,
      label: path,
      mono: true,
      sub: (api(path)?.methods ?? []).join(" · "),
    })),
    ...(g?.reaches.collections ?? r.collections).map(colNode),
  ];
  const drawn = new Set(nodes.map((n) => n.key));
  // Until the graph's lines are in (a route switch), only the page's direct imports, which are certain: no flash of an empty graph.
  const edges = g ? g.edges.filter((e) => drawn.has(e.from) && drawn.has(e.to) && e.from !== e.to) : r.components.map((k) => ({ from: self.key, to: `c:${k}`, crosses: false }));
  return { heads: ["Page", "Components", "Data and API"], nodes, edges };
}

const { X, WIDTH, H, PITCH, TOP } = COLS;
const W = [COLS.W, COLS.W, COLS.W];

function Graph({ structure, route, selected, graph, onSelect }: { structure: Structure; route: StructureRoute; selected: string; graph?: Loaded<GraphData>; onSelect: (key: string) => void }) {
  const { nodes, edges, heads } = graphOf(structure, route, graph?.state === "ready" ? graph.data : undefined);
  const rows = Math.max(1, ...[0, 1, 2].map((col) => nodes.filter((n) => n.col === col).length));
  const pos = new Map<string, { x: number; y: number; w: number }>();
  for (const col of [0, 1, 2] as const) {
    const inCol = nodes.filter((n) => n.col === col);
    const offset = ((rows - inCol.length) * PITCH) / 2; // shorter columns sit in the middle
    inCol.forEach((n, i) => pos.set(n.key, { x: X[col], y: TOP + offset + i * PITCH, w: W[col] }));
  }
  const height = TOP + rows * PITCH;
  const line = ({ from, to }: PathEdge) => {
    const s = pos.get(from)!;
    const t = pos.get(to)!;
    const [sx, sy, ty] = [s.x + s.w, s.y + H / 2, t.y + H / 2];
    if (s.x === t.x) return `M${sx} ${sy}h14V${ty}h-14`; // API route → collection, same column
    return `M${sx} ${sy}H${t.x - 22}V${ty}H${t.x}`;
  };
  // A selected collection or API route lights every line on a route from the page to it (plan 0067). A selected
  // component rings what it feeds.
  const key = (e: PathEdge) => `${e.from}>${e.to}`;
  const lit = selected !== routeKey(route) && (selected.startsWith("col:") || selected.startsWith("api:")) ? lightTo(edges, routeKey(route), selected) : undefined;
  const chain = new Set([selected, ...(lit?.nodes ?? [])]);
  if (selected.startsWith("c:")) for (const e of edges) if (chain.has(e.from)) chain.add(e.to); // edges run left to right, so one pass follows the chain
  const dark = (e: PathEdge) => (lit ? lit.edges.has(key(e)) : e.from === selected || e.to === selected || (chain.has(e.from) && chain.has(e.to)));

  return (
    <section
      aria-label={`Graph of ${route.path}`}
      className="flex min-w-0 flex-1 scroll-pb-10 flex-col overflow-auto rounded-(--radius-md) border border-line bg-surface"
      style={{
        backgroundImage: "radial-gradient(var(--line) 1px, transparent 1px)",
        backgroundSize: "16px 16px",
      }}
    >
      <div className="relative mx-auto shrink-0" style={{ width: WIDTH, height }}>
        {heads.map((h, i) => (
          <div key={h} className="absolute top-3.5 text-(length:--text-sm) font-medium text-fg-2" style={{ left: X[i] }}>
            {h}
          </div>
        ))}
        <svg aria-hidden="true" width={WIDTH} height={height} className="absolute inset-0" fill="none" strokeWidth="1.5">
          {[...edges]
            .sort((a, b) => Number(dark(a)) - Number(dark(b)))
            .map((e) => (
              <path key={key(e)} d={line(e)} {...edgeStroke(dark(e), e.crosses)} />
            ))}
        </svg>
        {nodes.map((n) => {
          const p = pos.get(n.key)!;
          return <NodeButton key={n.key} label={n.label} sub={n.sub} mono={n.mono} strong={n.strong} selected={n.key === selected} ring={chain.has(n.key)} style={{ left: p.x, top: p.y }} onPress={() => onSelect(n.key)} />;
        })}
      </div>
      <Legend items={legendOf(edges, dark, !!lit)} />
    </section>
  );
}

const promptFor = (project: string, { kicker, title, file, sections }: ReturnType<typeof describe>) =>
  [
    `${kicker} ${title} in ${project}${file ? ` (${file})` : ""}.`,
    ...sections.map(([head, body]) => (head.startsWith("Path") ? `${head}:\n${body}` : `${head}: ${body.replaceAll("\n", ", ")}.`)), // one path per line
    "Use nightdog_get_structure for the rest of the structure. What I want to change:",
  ].join("\n");

// `lit`: the paths to the selected collection or API route, one line each in the words of nightdog_get_structure.
function describe(s: Structure, route: StructureRoute, selected: string, lit?: { paths: DataPath[]; more: boolean }) {
  let kicker: string;
  let title: string;
  let file: string | undefined;
  let sections: [string, string][];
  const list = (items: string[]) => (items.length ? items.join("\n") : "none");

  if (selected.startsWith("c:")) {
    const c = s.components.find((x) => `c:${x.file}#${x.name}` === selected)!;
    kicker = "Component";
    title = c.name;
    file = c.file;
    sections = [
      ["Props", list(c.props)],
      ["Used in", list(c.usedIn)],
      ["Gets data from", list([...c.apis.map((p) => withCollections(s, p)), ...c.collections])],
    ];
  } else if (selected.startsWith("col:")) {
    const slug = selected.slice(4);
    const c = s.collections.find((x) => x.slug === slug);
    kicker = c?.global ? "Payload global" : "Payload collection";
    title = slug;
    file = c?.file;
    sections = [["Fields", c ? list(c.fields.map((f) => `${f.name}: ${f.type}`)) : "not found in the code"]];
  } else {
    const r = selected.startsWith("api:") ? s.routes.find((x) => x.kind === "api" && `api:${x.path}` === selected)! : route;
    kicker = r.kind === "api" ? "API route" : "Page";
    title = r.path;
    file = r.file;
    sections =
      r.kind === "api"
        ? [
            ["Methods", list(r.methods ?? [])],
            ["Collections", list(r.collections)],
            ["Called by", list(s.components.filter((c) => c.apis.includes(r.path)).map((c) => c.name))],
          ]
        : [
            ["Layouts", list(r.layouts)],
            ["Components", list(r.components.map((k) => k.split("#")[1]))],
            ["Data and API", list([...r.apis.map((p) => withCollections(s, p)), ...r.collections.filter((slug) => !viaApi(s, r.apis, slug))])],
          ];
  }
  if (lit?.paths.length) sections.push([lit.paths.length === 1 ? "Path" : "Paths", [...lit.paths.map((p) => formatPath(p)), ...(lit.more ? ["More paths exist."] : [])].join("\n")]);
  return { kicker, title, file, sections };
}

function Details({ structure, route, selected, graph, copied, onAsk, onOpen, children }: { structure: Structure; route: StructureRoute; selected: string; graph?: GraphData; copied: boolean; onAsk: () => void; onOpen: (file: string) => void; children?: ReactNode }) {
  const { kicker, title, file, sections } = describe(structure, route, selected);
  return (
    <aside aria-label="Details" className={`${card} flex w-64 shrink-0 flex-col gap-3.5 overflow-y-auto p-4`}>
      <div>
        <div className="text-(length:--text-sm) font-medium text-fg-2">{kicker}</div>
        <h2 className="m-0 mt-0.5 truncate text-(length:--text-md) font-semibold">{title}</h2>
        {file && <div className={`${mono} break-all text-fg-2`}>{file}</div>}
      </div>
      <p className="m-0 [overflow-wrap:anywhere]">{selected === routeKey(route) ? routeSentence(route, graph) : nodeSentence(structure, selected)}</p>
      {sections.map(([head, body]) => (
        <div key={head} className="border-t border-line pt-3">
          <div className="mb-1.5 font-semibold">{head}</div>
          <div className={`${mono} whitespace-pre-line leading-[1.7]`}>{body}</div>
        </div>
      ))}
      {children}
      <div className="mt-auto flex flex-wrap gap-2">
        {file && <Button onPress={() => onOpen(file)}>Open in editor</Button>}
        <Button variant="primary" onPress={onAsk}>
          {copied ? "Copied" : "Copy prompt"}
        </Button>
      </div>
    </aside>
  );
}

// Collections that are already shown behind one of these API routes.
const viaApi = (s: Structure, apis: string[], slug: string) => apis.some((p) => s.routes.find((x) => x.kind === "api" && x.path === p)?.collections.includes(slug));

const withCollections = (s: Structure, path: string) => {
  const api = s.routes.find((x) => x.kind === "api" && x.path === path);
  return api?.collections.length ? `${path} → ${api.collections.join(", ")}` : path;
};


import type { Collection } from "@nightdog/protocol";
import { Node, SyntaxKind, type ObjectLiteralExpression } from "ts-morph";
import { arrayProp, configObjects, stringProp } from "./parse.ts";
import { functionOf, importsOf, IN_PROJECT, nameOf } from "./routeChecks.ts";
import { constant, isFunction, keyOf, literal, reachOf, scoped, unwrap, type MayFind, type Reader } from "./readsOnly.ts";

// Reading a Payload collection runs its hooks, and those can do anything. For the live check: which can be read without.
// Also what is read along with it: a relationship is filled in with the other document, and that runs the hooks of that one.
const ON_READ = /^(?:beforeOperation|beforeRead|afterRead|afterOperation|afterError)$/; // afterError: also when someone is refused
const NOT_ON_READ = /^(?:admin|validate|custom|typescript|indexes|label|labels|filterOptions)$/;

interface Seen {
  hooked: boolean;
  to: Set<string>; // collections it fills in
  any: boolean; // rich text can hold a link to every collection
}

export function hookless(r: Reader, all: Collection[], configs: string[]): MayFind {
  const seen = new Map<string, Seen>();
  for (const c of all) {
    const known = seen.get(c.slug);
    let own: Seen;
    try {
      const sf = r.source(c.file);
      const objects = sf ? configObjects(sf).filter(([o]) => stringProp(o, "slug") === c.slug) : [];
      own = objects.length === 1 && !/\.hooks\b/.test(sf!.getText()) ? look(r, objects[0][0]) : { hooked: true, to: new Set(), any: false };
    } catch {
      own = { hooked: true, to: new Set(), any: false }; // too much to look at
    }
    seen.set(c.slug, known ? { ...own, hooked: true } : own); // two with one name: which one is used is not certain
  }
  if (configs.some((path) => wrapped(r, path))) for (const s of seen.values()) s.hooked = true;
  const some = [...seen.values()].some((s) => s.hooked);
  return (slug) => {
    if (slug === undefined || !seen.has(slug)) return false;
    const reached = new Set([slug]);
    for (const at of reached) {
      const s = seen.get(at);
      if (!s || s.hooked || (s.any && some)) return false;
      for (const to of s.to) reached.add(to);
    }
    return true;
  };
}

function look(r: Reader, start: ObjectLiteralExpression): Seen {
  const out: Seen = { hooked: false, to: new Set(), any: false };
  // `{ … } satisfies CollectionConfig` inside withSomething(…): that may add hooks.
  let up: Node = start;
  while (unwrap(up.getParent()) === start) up = up.getParent()!;
  if (!Node.isVariableDeclaration(up.getParent()) && !Node.isExportAssignment(up.getParent())) out.hooked = true;
  const reached = new Set<Node>([start]);
  const runs = (n: Node | undefined) => {
    const v = unwrap(n);
    if (!v || literal(v) !== undefined || /^(?:true|false|null|undefined|-?[\d.]+)$/.test(v.getText())) return;
    const to = Node.isIdentifier(v) ? (scoped(v) ?? r.target(v)?.node) : v;
    if (!to || !reachOf(r, to, () => false, { alone: true }).reads) out.hooked = true;
  };
  const visit = (n: Node): void => {
    r.spend();
    if (out.hooked || Node.isTypeNode(n)) return;
    const key = keyOf(n);
    if (key === "hooks") {
      const hooks = Node.isPropertyAssignment(n) ? unwrap(n.getInitializer()) : undefined;
      if (!Node.isObjectLiteralExpression(hooks) || hooks.getProperties().some((p) => !/^\w+$/.test(keyOf(p) ?? "") || ON_READ.test(keyOf(p)!))) out.hooked = true;
      return;
    }
    if (key === "strategies" || key === "blockReferences") return void (out.hooked = true); // asked on every request; or named somewhere else
    if (key === "endpoints") {
      // An own GET comes before Payload's, and `/:id` also catches `/init`.
      const list = Node.isPropertyAssignment(n) ? unwrap(n.getInitializer()) : undefined;
      if (/^false$/.test(list?.getText() ?? "")) return;
      const posts = (e: Node) => Node.isObjectLiteralExpression(e) && !e.getProperties().some(Node.isSpreadAssignment) && /^(?:post|put|patch|delete)$/i.test(stringProp(e, "method") ?? "");
      if (!Node.isArrayLiteralExpression(list) || !list.getElements().every((e) => posts(unwrap(e)!))) out.hooked = true;
      return;
    }
    if (key && NOT_ON_READ.test(key)) return;
    if (key === "access") {
      const rules = Node.isPropertyAssignment(n) ? unwrap(n.getInitializer()) : undefined;
      if (!Node.isObjectLiteralExpression(rules)) return runs(Node.isPropertyAssignment(n) ? n.getInitializer() : Node.isShorthandPropertyAssignment(n) ? n.getNameNode() : n);
      for (const p of rules.getProperties()) {
        if (!keyOf(p)) out.hooked = true;
        else if (/^read/.test(keyOf(p)!)) runs(Node.isPropertyAssignment(p) ? p.getInitializer() : Node.isShorthandPropertyAssignment(p) ? p.getNameNode() : p);
      }
      return;
    }
    if (key === "defaultValue") return runs(Node.isPropertyAssignment(n) ? n.getInitializer() : Node.isShorthandPropertyAssignment(n) ? n.getNameNode() : n);
    if (key === "relationTo" || (key === "collection" && Node.isPropertyAssignment(n))) {
      const v = Node.isPropertyAssignment(n) ? unwrap(n.getInitializer()) : undefined;
      const names = (Node.isArrayLiteralExpression(v) ? v.getElements() : [v]).map((e) => literal(unwrap(e)));
      for (const name of names) if (name === undefined) out.hooked = true;
      else out.to.add(name);
      return;
    }
    if (Node.isObjectLiteralExpression(n) && stringProp(n, "type") === "richText") out.any = true;
    if (Node.isComputedPropertyName(n)) return void (out.hooked = true);
    if (isFunction(n) && !reached.has(n)) return; // waits for something else
    if (Node.isIdentifier(n)) return named(n);
    if (Node.isPropertyAccessExpression(n)) {
      const to = Node.isIdentifier(n.getExpression()) ? r.member(n)?.node : undefined;
      return to ? void reached.add(to) : visit(n.getExpression());
    }
    n.forEachChild(visit);
  };
  const named = (n: Node) => {
    const p = n.getParent();
    if ((p as { getNameNode?: () => Node }).getNameNode?.() === n && !Node.isShorthandPropertyAssignment(p)) return;
    if (scoped(n) || /^(?:undefined|process|Boolean|String|Number|Object|Array|Date)$/.test(n.getText())) return;
    const to = r.target(n)?.node;
    if (to) {
      if (functionOf(to) ? Node.isCallExpression(p) && p.getExpression() === n : constant(to)) return void reached.add(functionOf(to) ?? to); // slugField()
      if (!functionOf(to)) out.hooked = true;
      return;
    }
    const spec = importsOf(n.getSourceFile()).get(n.getText())?.[0];
    if (!spec || IN_PROJECT.test(spec) || !/^(?:payload|@payloadcms\/.*)$/.test(spec)) out.hooked = true;
  };
  for (const node of reached) {
    if (/\.hooks\b/.test(node.getSourceFile().getText())) out.hooked = true; // Posts.hooks = …
    if (out.hooked) break;
    if (isFunction(node)) node.forEachChild(visit);
    else visit(node);
  }
  return out;
}

// Does the config put something around its collections? `collections: [audited(Posts)]` or `[…].map(audited)`.
// shortcut: a plugin can add hooks too, and is not looked at.
function wrapped(r: Reader, path: string): boolean {
  const sf = r.source(path);
  const config = sf?.getDescendantsOfKind(SyntaxKind.CallExpression).find((c) => nameOf(c) === "buildConfig")?.getArguments()[0];
  if (!Node.isObjectLiteralExpression(config) || /\.hooks\b/.test(sf!.getText()) || config.getProperties().some(Node.isSpreadAssignment)) return true;
  if (config.getProperty("hooks")) return true; // afterError runs when a stranger is refused
  const list = config.getProperty("collections");
  if (!list) return false;
  const value = Node.isPropertyAssignment(list) ? unwrap(list.getInitializer()) : undefined;
  if (!Node.isArrayLiteralExpression(value)) return true;
  return arrayProp(config, "collections").some((e) => !Node.isIdentifier(e) && !Node.isObjectLiteralExpression(e));
}

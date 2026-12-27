import { blockOf, cellText, dateInput, editable, fieldLabel, fromDateInput, gallery, humanize, UPLOAD_MAX } from "@nightdog/mcp/content-fields";
import type { BlockType, BlogChoice, BlogMedia, BlogRef, Field } from "@nightdog/protocol";
import { Button, ErrorLine, MenuButton, PanelSkeleton, Switch } from "@nightdog/ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { RichText } from "./RichText.tsx";
import { call } from "./sidecar.ts";

export const input = "h-(--size-input) w-full rounded-(--radius-sm) border border-line bg-bg px-2.5 text-(length:--text-ui) outline-none focus:ring-2 focus:ring-accent-4";
export const label = "mb-1 flex justify-between text-(length:--text-sm) text-fg-2";
export const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

// Photos per place, collection and id, so a gallery that is reordered or reopened does not fetch them again.
const photos = new Map<string, Promise<BlogMedia>>();
export type Media = { access: object & { url?: string }; on: string }; // the place and login of the record, for its photos

// One field of the form (plan 0057): simple types, rich text, photos, galleries, groups and lists.
// Relationships, blocks, json and uploads to more than one collection are shown read only and edited in Payload.
// shortcut: no localized values or conditions here; problems() checks the simple limits, Payload the rest on Opslaan.
export function FieldInput({ field: f, value, old, rows, media, onChange, ask }: { field: Field; value: unknown; old: unknown; rows: number; media: Media; onChange: (v: unknown) => void; ask?: () => void }) {
  const name = fieldLabel(f);
  const text = typeof value === "string" || typeof value === "number" ? String(value) : "";
  if (!editable(f) || (f.type === "richText" && value != null && typeof value !== "string"))
    return (
      <div>
        <div className={label}>
          <span>{name}</span>
          <span className="text-fg-3">{f.readOnly ? "read only" : "in Payload"}</span>
        </div>
        <div className="min-h-(--size-input) truncate rounded-(--radius-sm) bg-surface px-2.5 py-1 text-(length:--text-ui) text-fg-2">{cellText(f, value) || "Empty"}</div>
      </div>
    );
  if (f.type === "checkbox")
    return (
      <div className="flex items-center justify-between text-(length:--text-sm) text-fg-2">
        <span>{name}</span>
        <Switch label={name} isSelected={value === true} onChange={onChange} />
      </div>
    );
  if (f.type === "group") {
    const obj = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
    const before = (old && typeof old === "object" ? old : {}) as Record<string, unknown>;
    return (
      <fieldset className="m-0 min-w-0 border-0 p-0">
        <legend className="mb-1.5 p-0 text-(length:--text-sm) font-medium text-fg-1">{name}</legend>
        <div className="flex flex-col gap-3 rounded-(--radius-sm) border border-line p-3">
          {f.fields!.map((s) => (
            <FieldInput key={s.name} field={s} value={obj[s.name]} old={before[s.name]} rows={rows} media={media} onChange={(v) => onChange({ ...obj, [s.name]: v })} />
          ))}
        </div>
      </fieldset>
    );
  }
  if (f.type === "relationship") return <Relation name={name} collection={f.relationTo![0]} many={!!f.list} value={value} media={media} onChange={onChange} />;
  if (f.type === "array" || f.type === "blocks") return <Rows field={f} value={Array.isArray(value) ? value : []} old={Array.isArray(old) ? old : []} rows={rows} media={media} onChange={onChange} />;
  if (f.type === "upload") {
    const slug = f.relationTo![0];
    if (!f.list) return <Photo name={name} collection={slug} id={(value ?? null) as BlogRef | null} media={media} onChange={onChange} />;
    const ids = (Array.isArray(value) ? value : []) as (BlogRef | null)[];
    return (
      <PhotoGrid name={name} count={ids.length} onAdd={() => onChange([...ids, null])}>
        {ids.map((id, i) => (
          <Photo key={`${String(id)}:${i}`} collection={slug} id={id} media={media} onChange={(v) => onChange(v === null ? ids.filter((_, k) => k !== i) : ids.map((x, k) => (k === i ? v : x)))} />
        ))}
      </PhotoGrid>
    );
  }
  if (f.type === "richText")
    return (
      <div>
        <div className={label}>
          <span>{name}</span>
        </div>
        <RichText label={name} value={value} onChange={onChange} ask={ask} />
      </div>
    );
  if (f.list) return <Chips field={f} value={value} old={old} onChange={onChange} />;
  return (
    <label className="block">
      <span className={label}>
        {name}
        {f.required && <span className="sr-only"> (required)</span>}
      </span>
      {f.type === "textarea" ? (
        <textarea value={text} rows={rows} onChange={(e) => onChange(e.target.value)} className="block w-full resize-y rounded-(--radius-sm) border border-line bg-bg px-2.5 py-1.5 text-(length:--text-ui) leading-relaxed outline-none focus:ring-2 focus:ring-accent-4" />
      ) : f.type === "select" ? (
        <select value={text} onChange={(e) => onChange(e.target.value || null)} className={input}>
          <option value="">–</option>
          {/* the record's own value is always there, also when the index does not know it as an option */}
          {[...new Set([...(f.options ?? []), ...[old, text].filter((v): v is string => typeof v === "string" && v !== "")])].map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      ) : f.type === "date" ? (
        <input type="date" value={dateInput(value)} onChange={(e) => onChange(fromDateInput(e.target.value, old))} className={input} />
      ) : (
        <input type={f.type === "email" ? "email" : "text"} inputMode={f.type === "number" ? "decimal" : undefined} value={text} onChange={(e) => onChange(f.type === "number" && e.target.value === "" ? null : e.target.value)} className={input} />
      )}
    </label>
  );
}

// Several values of one field: a select's options, or typed ones such as tags. Each is a chip that can go.
function Chips({ field: f, value, old, onChange }: { field: Field; value: unknown; old: unknown; onChange: (v: unknown) => void }) {
  const [typed, setTyped] = useState("");
  const name = fieldLabel(f);
  const list = Array.isArray(value) ? value.map(String) : [];
  const set = (next: string[]) => onChange(next.length || old != null ? next : old); // emptied again: as it was
  const add = () => {
    const t = typed.trim();
    if (t && !list.includes(t)) set([...list, t]);
    setTyped("");
  };
  const open = (f.options ?? []).filter((o) => !list.includes(o));
  return (
    <div>
      <span className={label}>{name}</span>
      {list.length > 0 && (
        <ul aria-label={name} className="m-0 mb-1.5 flex list-none flex-wrap gap-1 p-0">
          {list.map((v, i) => (
            <li key={`${v}:${i}`} className="inline-flex h-6 max-w-full items-center gap-1 rounded-full bg-surface pl-2.5 pr-1 text-(length:--text-sm)">
              <span className="min-w-0 truncate">{v}</span>
              <button type="button" aria-label={`Remove ${v}`} onClick={() => set(list.filter((_, k) => k !== i))} className="-my-1 -mr-1.5 grid size-(--size-button) shrink-0 place-items-center rounded-full text-fg-2 outline-none hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-accent-4">
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      {f.type === "text" ? (
        <input
          aria-label={`Add to ${lower(name)}`}
          value={typed}
          maxLength={100}
          onChange={(e) => setTyped(e.target.value)}
          onBlur={add} // typed and then a click on Save: not lost
          onKeyDown={(e) => (e.key === "Enter" || e.key === ",") && (e.preventDefault(), add())}
          placeholder="Add"
          className={input}
        />
      ) : (
        <select aria-label={`Add to ${lower(name)}`} value="" disabled={!open.length} onChange={(e) => e.target.value && set([...list, e.target.value])} className={input}>
          <option value="">{open.length ? "Add" : "No more choices"}</option>
          {open.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

// Names of linked records per place, collection and id, as Payload's title field gives them.
const names = new Map<string, string>();

// A relationship to one collection (plan 0058): the linked records by name, another one from a search, Weghalen.
function Relation({ name, collection, many, value, media, onChange }: { name: string; collection: string; many: boolean; value: unknown; media: Media; onChange: (v: unknown) => void }) {
  const ids = (many ? (Array.isArray(value) ? value : []) : value == null ? [] : [value]).filter((x): x is BlogRef => typeof x === "string" || typeof x === "number");
  const [picking, setPicking] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [, rerender] = useState(0);
  const keyOf = (id: BlogRef) => [media.access.url, collection, String(id)].join("\0");
  useEffect(() => {
    const missing = ids.filter((id) => !names.has(keyOf(id)));
    if (!missing.length) return;
    let live = true;
    call<BlogChoice[]>("content.choices", { ...media.access, collection, ids: missing }).then(
      (list) => {
        for (const c of list) names.set(keyOf(c.value), c.label);
        if (live) rerender((n) => n + 1);
      },
      (e) => live && setProblem((e as Error).message),
    );
    return () => void (live = false);
  }, [ids.map(String).join(","), collection, media.access.url]);
  const pick = (v: BlogRef, label: string) => {
    names.set(keyOf(v), label);
    setPicking(false);
    onChange(many ? (ids.some((x) => String(x) === String(v)) ? ids : [...ids, v]) : v);
  };
  const remove = (id: BlogRef) => onChange(many ? ids.filter((x) => x !== id) : null);
  return (
    <div className="min-w-0">
      <span className={label}>{name}</span>
      {ids.length > 0 && (
        <ul className="m-0 mb-1.5 flex list-none flex-col gap-1 p-0">
          {ids.map((id) => (
            <li key={String(id)} className="flex min-h-(--size-input) items-center justify-between gap-2 rounded-(--radius-sm) border border-line pl-2.5 text-(length:--text-ui)">
              <span className="min-w-0 truncate">{names.get(keyOf(id)) ?? `#${id}`}</span>
              <Button variant="ghost" onPress={() => remove(id)}>
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Button onPress={() => setPicking((p) => !p)}>{many ? "Add" : ids.length ? "Change" : "Choose"}</Button>
      {picking && <MediaPicker noun="record" list={(search) => call<BlogChoice[]>("content.choices", { ...media.access, collection, search })} onPick={pick} />}
      {problem && <ErrorLine>{problem}</ErrorLine>}
    </div>
  );
}

// A list (Payload array): rows with their own fields, moved and removed here; a row keeps its id, so Payload keeps
// what the form does not show. A list of only a photo is a gallery.
function Rows({ field: f, value, old, rows, media, onChange }: { field: Field; value: unknown[]; old: unknown[]; rows: number; media: Media; onChange: (v: unknown[]) => void }) {
  const name = fieldLabel(f);
  const obj = (r: unknown) => (r && typeof r === "object" ? r : {}) as Record<string, unknown>;
  const set = (i: number, row: unknown) => onChange(value.map((r, k) => (k === i ? row : r)));
  const move = (i: number, by: number) => {
    const next = [...value];
    next.splice(i + by, 0, ...next.splice(i, 1));
    onChange(next);
  };
  const remove = (i: number) => onChange(value.filter((_, k) => k !== i));
  const oldOf = (r: unknown) => obj(old.find((o) => obj(r).id != null && obj(o).id === obj(r).id));
  if (gallery(f)) {
    const image = f.fields![0];
    return (
      <PhotoGrid name={name} count={value.length} onAdd={() => onChange([...value, { _key: crypto.randomUUID(), [image.name]: null }])}>
        {value.map((r, i) => (
          <Photo key={rowKey(r, i)} collection={image.relationTo![0]} id={(obj(r)[image.name] ?? null) as BlogRef | null} media={media} onChange={(v) => (v === null ? remove(i) : set(i, { ...obj(r), [image.name]: v }))}>
            <RowMoves index={i} count={value.length} onMove={move} />
          </Photo>
        ))}
      </PhotoGrid>
    );
  }
  return (
    <fieldset className="m-0 min-w-0 border-0 p-0">
      <legend className="mb-1.5 p-0 text-(length:--text-sm) font-medium text-fg-1">{name}</legend>
      <div className="flex flex-col gap-2">
        {value.map((r, i) => (
          <div key={rowKey(r, i)} className="rounded-(--radius-sm) border border-line p-3">
            <div className="mb-2 flex items-center justify-between gap-2 text-(length:--text-sm) text-fg-2">
              <span className="tabular-nums">{f.type === "blocks" ? `${i + 1}. ${blockName(f, r)}` : `${i + 1}.`}</span>
              <div className="flex gap-1">
                <RowMoves index={i} count={value.length} onMove={move} />
                <Button variant="ghost" onPress={() => remove(i)}>
                  Remove
                </Button>
              </div>
            </div>
            {f.type === "blocks" && !blockOf(f, r) ? (
              <div className="text-fg-2">In Payload</div>
            ) : (
              <div className="flex flex-col gap-3">
                {(f.type === "blocks" ? (blockOf(f, r)?.fields ?? []) : f.fields!).map((s) => (
                  <FieldInput key={s.name} field={s} value={obj(r)[s.name]} old={oldOf(r)[s.name]} rows={rows} media={media} onChange={(v) => set(i, { ...obj(r), [s.name]: v })} />
                ))}
              </div>
            )}
          </div>
        ))}
        <div>
          {f.type !== "blocks" ? (
            <Button onPress={() => onChange([...value, { _key: crypto.randomUUID() }])}>Add row</Button>
          ) : f.blocks!.length === 1 ? (
            <Button onPress={() => onChange([...value, { _key: crypto.randomUUID(), blockType: f.blocks![0].slug }])}>Add {lower(blockLabel(f.blocks![0]))}</Button>
          ) : (
            <MenuButton label="Add block" items={f.blocks!.map((b) => ({ id: b.slug, text: blockLabel(b) }))} onAction={(slug) => onChange([...value, { _key: crypto.randomUUID(), blockType: slug }])}>
              Add block
            </MenuButton>
          )}
        </div>
      </div>
    </fieldset>
  );
}

// A block type's label, else its slug as words; a row of a type the index does not know shows its blockType.
const blockLabel = (b: BlockType) => b.label ?? humanize(b.slug);
const blockName = (f: Field, r: unknown) => {
  const b = blockOf(f, r);
  return b ? blockLabel(b) : humanize(String((r as { blockType?: unknown } | null)?.blockType ?? "block"));
};

// A new row has no id until Payload saves it: a key of the screen's own, which the save leaves out (only known fields go).
const rowKey = (r: unknown, i: number) => {
  const o = (r && typeof r === "object" ? r : {}) as { id?: unknown; _key?: unknown };
  return String(o.id ?? o._key ?? `new-${i}`);
};

const RowMoves = ({ index, count, onMove }: { index: number; count: number; onMove: (i: number, by: number) => void }) => (
  <>
    <Button variant="ghost" isDisabled={index === 0} onPress={() => onMove(index, -1)}>
      Move up
    </Button>
    <Button variant="ghost" isDisabled={index === count - 1} onPress={() => onMove(index, 1)}>
      Move down
    </Button>
  </>
);

function PhotoGrid({ name, count, onAdd, children }: { name: string; count: number; onAdd: () => void; children: ReactNode }) {
  return (
    <fieldset className="m-0 min-w-0 border-0 p-0">
      <legend className="mb-1.5 p-0 text-(length:--text-sm) font-medium text-fg-1">{name}</legend>
      <div className="@container">
        <div className="grid gap-3 @md:grid-cols-2 @3xl:grid-cols-3">{children}</div>
      </div>
      <Button className={count ? "mt-2" : undefined} onPress={onAdd}>
        Add photo
      </Button>
    </fieldset>
  );
}

// One photo of an upload field: its thumbnail through the record's login, another existing one, or a new upload.
function Photo({ name, collection, id, media, onChange, children }: { name?: string; collection: string; id: BlogRef | null; media: Media; onChange: (v: BlogRef | null) => void; children?: ReactNode }) {
  const [doc, setDoc] = useState<{ id: BlogRef; value?: BlogMedia; error?: string }>();
  const [picking, setPicking] = useState(false);
  const [file, setFile] = useState<File>();
  const [alt, setAlt] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const chooser = useRef<HTMLInputElement>(null);
  // An upload ends later: it goes into the form as it is then, not as it was when the upload started.
  const latest = useRef(onChange);
  latest.current = onChange;
  const mounted = useRef(true);
  useEffect(() => () => void (mounted.current = false), []);
  useEffect(() => {
    if (id === null) return setDoc(undefined);
    setDoc({ id });
    const key = [media.access.url, collection, id].join("\0");
    if (photos.size > 300) photos.clear(); // thumbnails are data: URLs; keep memory bounded
    if (!photos.has(key)) photos.set(key, call<BlogMedia>("content.media", { ...media.access, collection, id: String(id) }).catch((e) => (photos.delete(key), Promise.reject(e))));
    photos.get(key)!.then(
      (value) => setDoc((d) => (d?.id === id ? { id, value } : d)),
      (e) => setDoc((d) => (d?.id === id ? { id, error: (e as Error).message } : d)),
    );
  }, [id, collection, media.access.url]);
  const pick = (f?: File) => {
    setProblem(undefined);
    if (f && f.size > UPLOAD_MAX) return setProblem("This photo is larger than 10 MB");
    setFile(f);
    setAlt("");
    setPicking(false);
  };
  const upload = async () => {
    if (!file) return;
    setBusy(true);
    setProblem(undefined);
    try {
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
        reader.onerror = () => reject(new Error("This file could not be read"));
        reader.readAsDataURL(file);
      });
      const made = await call<BlogMedia>("content.upload", { ...media.access, collection, name: file.name, type: file.type, data, alt });
      photos.set([media.access.url, collection, made.id].join("\0"), Promise.resolve(made));
      if (!mounted.current) return; // the tile was removed meanwhile; the photo stays in Payload's media
      setFile(undefined);
      latest.current(made.id);
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const shown = doc?.value;
  return (
    <div className={name ? "min-w-0 max-w-80" : "min-w-0"}>
      {name && <span className={label}>{name}</span>}
      {id === null ? (
        <div className="flex aspect-[4/3] items-center justify-center rounded-(--radius-sm) border border-dashed border-line text-(length:--text-sm) text-fg-2">No photo</div>
      ) : doc?.error ? (
        <div role="alert" className="flex aspect-[4/3] items-center justify-center rounded-(--radius-sm) border border-line p-3 text-center text-(length:--text-sm) text-error-fg">
          {doc.error}
        </div>
      ) : !shown ? (
        <div className="aspect-[4/3] animate-pulse rounded-(--radius-sm) bg-surface" />
      ) : shown.thumb ? (
        <img src={shown.thumb} alt={shown.alt ?? ""} className="block aspect-[4/3] w-full rounded-(--radius-sm) border border-line object-cover" />
      ) : (
        <div className="flex aspect-[4/3] items-center justify-center rounded-(--radius-sm) border border-line bg-surface text-(length:--text-sm) text-fg-2">No preview</div>
      )}
      {shown && (
        <div className="mt-1.5 flex items-baseline justify-between gap-2 text-(length:--text-sm)">
          <span className="min-w-0 truncate">{shown.filename ?? `#${shown.id}`}</span>
          {shown.width && shown.height && <span className="shrink-0 text-fg-2 tabular-nums">{`${shown.width} × ${shown.height}`}</span>}
        </div>
      )}
      <div className="mt-1.5 flex flex-wrap gap-1">
        <Button onPress={() => setPicking((p) => !p)}>{id === null ? "Choose" : "Replace"}</Button>
        <Button onPress={() => chooser.current?.click()}>Upload</Button>
        {children}
        {(id !== null || children) && (
          <Button variant="ghost" onPress={() => onChange(null)}>
            Remove
          </Button>
        )}
      </div>
      <input ref={chooser} type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/avif" className="hidden" onChange={(e) => (pick(e.target.files?.[0]), (e.target.value = ""))} />
      {picking && <MediaPicker list={(search) => call<BlogChoice[]>("content.mediaList", { ...media.access, collection, search })} onPick={(v) => (setPicking(false), onChange(v))} />}
      {file && (
        <div className="mt-1.5 flex flex-col gap-1.5 rounded-(--radius-sm) border border-line p-2">
          <span className="truncate text-(length:--text-sm)">{file.name}</span>
          <label className="block">
            <span className={label}>Alt text</span>
            <input value={alt} maxLength={1000} disabled={busy} onChange={(e) => setAlt(e.target.value)} className={input} />
          </label>
          <div className="flex gap-1">
            <Button variant="primary" isDisabled={busy} onPress={upload}>
              Upload{media.on}
            </Button>
            <Button variant="ghost" isDisabled={busy} onPress={() => setFile(undefined)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      {problem && <ErrorLine>{problem}</ErrorLine>}
      {name && shown?.alt !== undefined && <AltText key={String(shown.id)} doc={shown} collection={collection} media={media} onSaved={(value) => setDoc({ id: shown.id, value })} />}
    </div>
  );
}

// The alt text is on the photo itself, which has no draft and is shared by every record that uses it: saved on its own
// click, with the photo's own updatedAt.
function AltText({ doc, collection, media, onSaved }: { doc: BlogMedia; collection: string; media: Media; onSaved: (doc: BlogMedia) => void }) {
  const [alt, setAlt] = useState(doc.alt ?? "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const save = async () => {
    const key = [media.access.url, collection, doc.id].join("\0");
    setBusy(true);
    setProblem(undefined);
    try {
      const saved = await call<BlogMedia>("media.alt", { ...media.access, collection, id: String(doc.id), alt, base: doc.updatedAt });
      photos.set(key, Promise.resolve(saved));
      onSaved(saved);
    } catch (e) {
      photos.delete(key); // someone else changed it: read again when the record opens again
      setProblem((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <label className="mt-2.5 block">
        <span className={label}>Alt text</span>
        <textarea value={alt} maxLength={1000} disabled={busy} onChange={(e) => setAlt(e.target.value)} rows={2} className="block w-full resize-none rounded-(--radius-sm) border border-line bg-bg px-2.5 py-1.5 text-(length:--text-ui) outline-none focus:ring-2 focus:ring-accent-4 disabled:bg-surface" />
      </label>
      {alt !== doc.alt && (
        <Button className="mt-1.5" isDisabled={busy} onPress={save}>
          Save alt text{media.on}
        </Button>
      )}
      {problem && <ErrorLine>{problem}</ErrorLine>}
    </>
  );
}

// Replace: 20 media docs, newest first, or those whose file name contains the words ; or linked records by name.
function MediaPicker({ list: fetchList, onPick, noun = "photo" }: { list: (search: string) => Promise<BlogChoice[]>; onPick: (v: BlogRef, label: string) => void; noun?: "photo" | "record" }) {
  const [search, setSearch] = useState("");
  const [list, setList] = useState<{ search: string; items?: BlogChoice[]; error?: string }>();
  useEffect(() => {
    let live = true; // a late answer for older words is dropped
    const timer = setTimeout(
      () =>
        fetchList(search).then(
          (items) => live && setList({ search, items }),
          (e) => live && setList({ search, error: (e as Error).message }),
        ),
      search ? 250 : 0,
    );
    return () => ((live = false), clearTimeout(timer));
  }, [search]);
  return (
    <div className="mt-1.5 rounded-(--radius-sm) border border-line p-1.5">
      <input aria-label={noun === "photo" ? "Search photos" : "Search records"} value={search} onChange={(e) => setSearch(e.target.value)} placeholder={noun === "photo" ? "Search by file name" : "Search by name"} className={input} />
      {list?.error ? (
        <div role="alert" className="mt-1.5 text-(length:--text-sm) text-error-fg">
          {list.error}
        </div>
      ) : !list?.items ? (
        <PanelSkeleton rows={3} />
      ) : !list.items.length ? (
        <div className="px-1 py-2 text-(length:--text-sm) text-fg-2">{noun === "photo" ? "No photos found" : "Nothing found"}</div>
      ) : (
        <ul aria-label={noun === "photo" ? "Photos" : "Records"} className="m-0 mt-1 max-h-48 list-none overflow-y-auto p-0">
          {list.items.map((m) => (
            <li key={String(m.value)}>
              <button type="button" onClick={() => onPick(m.value, m.label)} className="block w-full truncate rounded-(--radius-sm) px-2 py-1.5 text-left text-(length:--text-sm) outline-none hover:bg-surface focus-visible:ring-2 focus-visible:ring-accent-4">
                {m.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

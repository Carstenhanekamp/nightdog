import type { BranchScan, Finding, GitOverview } from "@nightdog/protocol";
import { Badge, Button, ErrorLine, PanelSkeleton } from "@nightdog/ui";
import { useEffect, useState } from "react";
import { ago } from "./Git.tsx";
import { card, mono, sub } from "./parts.tsx";
import { call, on } from "./sidecar.ts";
import { branchNote, SwitchBranch } from "./SwitchBranch.tsx";

// Scans on any branch (plan 0070, step 6), on Issues and Security: pick a branch, Nightdog scans a clean copy of it and of its base,
// or puts the folder on it (plan 0089). The base branch itself has nothing to compare with, so there is only the switch.
const select = "h-(--size-input) max-w-56 rounded-(--radius-sm) border border-line bg-bg px-2 text-fg outline-none focus:ring-2 focus:ring-accent-4";
const placeOf = (f: Finding) => [f.file && (f.line ? `${f.file}:${f.line}` : f.file), f.package].filter(Boolean).join(" · ");

export function BranchScanCard() {
  const [git, setGit] = useState<GitOverview | null>();
  const [branch, setBranch] = useState("");
  const [scan, setScan] = useState<BranchScan | null>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string>();
  const [switching, setSwitching] = useState(false);
  useEffect(() => {
    const read = () => void call<GitOverview | null>("git.get").then(setGit, () => setGit(null));
    read();
    return on("git.moved", read);
  }, []);
  useEffect(() => {
    setScan(undefined);
    setFailed(undefined);
    if (branch) call<BranchScan | null>("branch.scanned", { branch }).then(setScan, () => setScan(null));
  }, [branch]);
  if (!git || git.branches.length < 2) return null; // only the base branch: its findings are on this page
  const run = async () => {
    setBusy(true);
    setFailed(undefined);
    await call<BranchScan>("branch.scan", { branch }).then(setScan, (e: Error) => setFailed(e.message));
    setBusy(false);
  };
  const chosen = git.branches.find((b) => b.name === branch);
  const head = chosen?.head;
  const rows = scan ? [...scan.added.map((f) => ({ f, added: true })), ...scan.fixed.map((f) => ({ f, added: false }))] : [];
  return (
    <section aria-label="Branch" className={`shrink-0 overflow-hidden ${card}`}>
      <div className="flex flex-wrap items-center gap-2.5 px-4 py-2.5">
        <h2 className="m-0 text-(length:--text-ui) font-semibold">Branch</h2>
        <select aria-label="Branch" value={branch} onChange={(e) => setBranch(e.target.value)} className={`${select} ${mono}`}>
          <option value="">Choose a branch</option>
          {git.branches.map((b) => (
            <option key={b.name} value={b.name}>
              {b.name}
              {branchNote(b)}
            </option>
          ))}
        </select>
        {scan && (
          <span className={sub}>
            {scan.added.length} new · {scan.fixed.length} fixed · compared with <span className={mono}>{scan.base}</span> · {ago(scan.ranAt)}
            {head && !scan.commit.startsWith(head) && " · newer commits"}
          </span>
        )}
        {chosen && (
          <span className="ml-auto flex gap-2">
            {!chosen.current && <Button onPress={() => setSwitching(true)}>Switch to branch</Button>}
            {branch !== git.defaultBranch && (
              <Button isDisabled={busy} onPress={() => void run()}>
                {busy ? "Scanning…" : scan ? "Scan again" : "Scan branch"}
              </Button>
            )}
          </span>
        )}
      </div>
      {switching && <SwitchBranch branches={git.branches} initial={branch} onClose={() => setSwitching(false)} />}
      {failed && <ErrorLine className="px-4 pb-3">{failed}</ErrorLine>}
      {busy && !scan && (
        <div className="px-4 pb-3">
          <PanelSkeleton rows={2} slow="Scanning a copy of the branch and of its base…" />
        </div>
      )}
      {scan?.errors.map((e) => (
        <ErrorLine key={e.source} className="px-4 pb-2">
          {e.source}: {e.error}
        </ErrorLine>
      ))}
      {scan && !rows.length && !scan.errors.length && <div className={`px-4 pb-3 ${sub}`}>Nothing new and nothing fixed on this branch.</div>}
      {rows.length > 0 && (
        <ul className="m-0 list-none border-t border-line p-0">
          {rows.map(({ f, added }) => (
            <li key={`${added}-${f.key}`} className="flex items-center gap-3 border-b border-line px-4 py-2 last:border-0">
              <span className="min-w-0 flex-1">
                <span className="block break-words">{f.title}</span>
                {placeOf(f) && <span className={`block truncate ${sub} ${mono}`}>{placeOf(f)}</span>}
              </span>
              <span className={sub}>{f.severity}</span>
              <Badge tone={added ? "error" : "live"}>{added ? "New on this branch" : "Fixed on this branch"}</Badge>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

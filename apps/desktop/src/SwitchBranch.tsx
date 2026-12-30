import type { GitBranch, SwitchCheck, SwitchResult } from "@nightdog/protocol";
import { Button, Dialog, ErrorLine, PanelSkeleton } from "@nightdog/ui";
import { useEffect, useState, type ReactNode } from "react";
import { field, mono, sub } from "./parts.tsx";
import { call } from "./sidecar.ts";

const FILES = 5;
export const branchNote = (b: GitBranch) => (b.current ? " · your folder" : b.remote === "only" ? " · only on GitHub" : "");

// Switch branch (plan 0089): puts the user's folder on another branch, after saying what comes along. App reads everything again on git.moved.
export function SwitchBranch({ branches, initial, onClose }: { branches: GitBranch[]; initial?: string; onClose: () => void }) {
  const [branch, setBranch] = useState(initial ?? "");
  const [check, setCheck] = useState<SwitchCheck>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<SwitchResult>();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    setCheck(undefined);
    setError(undefined);
    if (!branch) return;
    let live = true;
    call<SwitchCheck>("git.switchCheck", { branch }).then((c) => live && setCheck(c), (e: Error) => live && setError(e.message));
    return () => void (live = false);
  }, [branch]);
  const submit = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const result = await call<SwitchResult>("git.switch", { branch });
      if (result.install || result.kept) setDone(result);
      else onClose();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };
  const line = (text: ReactNode) => <li className="border-b border-line py-2 last:border-0">{text}</li>;

  if (done)
    return (
      <Dialog title={`Your folder is on ${branch}`} isOpen onClose={onClose}>
        {done.kept && <p className="mt-4 mb-0">{done.kept}</p>}
        {done.install && (
          <div className="mt-4">
            <p className="m-0">This branch uses other packages. Install them in a terminal, in your project:</p>
            <div className="mt-2 flex items-center justify-between gap-2 rounded-(--radius-sm) border border-line px-2.5 py-1.5">
              <code className={mono}>{done.install}</code>
              <Button aria-label="Copy command" onPress={() => void navigator.clipboard.writeText(done.install!).then(() => setCopied(true), () => {})}>
                {copied ? "Copied" : "Copy"}
              </Button>
            </div>
          </div>
        )}
        <div className="mt-5 flex justify-end">
          <Button autoFocus variant="primary" onPress={onClose}>
            Done
          </Button>
        </div>
      </Dialog>
    );
  const n = check?.changed.length ?? 0;
  return (
    <Dialog title="Switch branch" isOpen isBusy={busy} onClose={onClose}>
      <form onSubmit={(e) => (e.preventDefault(), void submit())} className="mt-4">
        <label className="block">
          <span className="mb-1 block text-(length:--text-sm) font-medium text-fg-2">Branch</span>
          <select autoFocus value={branch} disabled={busy} onChange={(e) => setBranch(e.target.value)} className={`${field} h-(--size-input) ${mono}`}>
            <option value="" disabled>
              Choose a branch
            </option>
            {branches.map((b) => (
              <option key={b.name} value={b.name} disabled={b.current}>
                {b.name}
                {branchNote(b)}
              </option>
            ))}
          </select>
        </label>
        {branch && !check && !error && (
          <div className="mt-3">
            <PanelSkeleton rows={1} slow="Looking at your folder…" />
          </div>
        )}
        {check?.blocked ? (
          <ErrorLine className="mt-3">{check.blocked}</ErrorLine>
        ) : (
          check && (
            <ul className="m-0 mt-2 list-none p-0">
              {n > 0 &&
                line(
                  <>
                    {n === 1 ? "1 changed file is not committed and comes along:" : `${n} changed files are not committed and come along:`}
                    <ul className={`m-0 mt-1 list-none p-0 break-all ${sub} ${mono}`}>
                      {check.changed.slice(0, FILES).map((f) => (
                        <li key={f}>{f}</li>
                      ))}
                    </ul>
                    {n > FILES && <span className={sub}>and {n - FILES} more</span>}
                  </>,
                )}
              {check.task && line(`An AI tool works on “${check.task}”. If it works in this folder, it goes on on the other branch.`)}
              {check.server === "own" && line("The dev server stops. It starts again when you open a page.")}
              {check.server === "other" && line("Your dev server keeps running and will show the other branch.")}
              {check.install && line("This branch uses other packages. You install them after the switch.")}
            </ul>
          )
        )}
        {error && <ErrorLine className="mt-3">{error}</ErrorLine>}
        <div className="mt-5 flex justify-end gap-2">
          <Button onPress={onClose} isDisabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" isDisabled={busy || !check || !!check.blocked}>
            {busy ? "Switching…" : n ? "Switch and take them along" : "Switch"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

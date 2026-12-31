import type { Project } from "@nightdog/protocol";
import { Button } from "@nightdog/ui";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "./editor.ts";
import { ago } from "./Git.tsx";
import { proofName } from "./LiveCheck.tsx";
import { keyName, messageOf, newKey, small, useWatch, WatchCard } from "./WhoHasAccess.tsx";

// What everyone can see of the live site (plan 0096, step 4), compared with what the user confirmed. For every stack.
export function SeenFromOutsideCard({ project, onChange, onDomains }: { project: Project; onChange: () => void; onDomains: () => void }) {
  const w = useWatch("outside", project, onChange);
  const { load, d, site, key, running, setFailed, work } = w;
  const check = async () => {
    if (!site) return;
    try {
      const code = (await invoke<string | null>("secret_get", { name: proofName(project) })) ?? undefined;
      const mine = key ?? newKey();
      if (!(await work("check", { key: mine, isNew: !key, code })) || key) return;
      w.keep(mine);
      await invoke("secret_set", { name: keyName("outside", site), value: mine });
    } catch (e) {
      setFailed(messageOf(e));
    }
  };
  const text =
    load.state === "loading"
      ? "Reading…"
      : load.state === "error"
        ? load.message
        : !site
          ? "Needs the address of your site"
          : d!.problem
            ? [`${d!.problem.text}.`, d!.checkedAt ? `Last seen ${ago(d!.checkedAt)}` : ""].filter(Boolean).join(" ")
            : d!.checkedAt
              ? ago(d!.checkedAt)
              : "Pages, languages, code from other addresses";
  return (
    <WatchCard
      w={w}
      title="Seen from outside"
      idle="Not checked"
      reads="Pages, languages, code from other addresses"
      docs="seen-from-outside"
      text={text}
      onVisit={(url) => void openUrl(url).catch((e) => setFailed(messageOf(e)))}
      onDomains={onDomains}
      stop={{ label: "Forget", title: "Forget what you confirmed?", text: "Nightdog forgets what it saw on this site, what you confirmed and the history. The next check is a first look." }}
      actions={
        <Button isDisabled={running} onPress={() => void check()}>
          {running ? "Checking…" : d?.checkedAt ? "Check again" : "Check"}
        </Button>
      }
    >
      {!d?.problem && d?.notes && <ul className={`m-0 list-none p-0 ${small}`}>{d.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
    </WatchCard>
  );
}

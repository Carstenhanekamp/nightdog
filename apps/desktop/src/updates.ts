import { relaunch } from "@tauri-apps/plugin-process";
import { check, type DownloadEvent } from "@tauri-apps/plugin-updater";
import { useSyncExternalStore } from "react";

// Updates (plan 0087, decision 0132): looking is automatic, downloading and installing only on the user's click.
export type UpdateState =
  | { state: "idle" | "looking" | "none" }
  | { state: "available"; version: string }
  | { state: "installing"; version: string; percent?: number }
  | { state: "failed"; message: string };

type Found = { version: string; downloadAndInstall: (on: (e: DownloadEvent) => void, options: { timeout: number }) => Promise<void> };
type Tools = { check: (options: { timeout: number }) => Promise<Found | null>; relaunch: () => Promise<void> };

const text = (e: unknown) => (e instanceof Error ? e.message : String(e)); // the plugin rejects with a string

export function makeUpdates(tools: Tools) {
  let state: UpdateState = { state: "idle" };
  let found: Found | null = null;
  const now = () => state; // for after an await: TypeScript would keep the state from before it
  const listeners = new Set<() => void>();
  const set = (next: UpdateState) => {
    state = next;
    listeners.forEach((l) => l());
  };
  return {
    get: now,
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    // An automatic look that fails (offline) says nothing; one on a click does. True when there was an answer.
    async look(byUser = false): Promise<boolean> {
      if (state.state === "installing") return false;
      if (byUser) set({ state: "looking" });
      try {
        const answer = await tools.check({ timeout: 30_000 });
        if (now().state === "installing") return true; // the user was faster
        found = answer;
        set(found ? { state: "available", version: found.version } : { state: "none" });
        return true;
      } catch (e) {
        console.error("updates:", text(e));
        if (byUser) set({ state: "failed", message: "Could not look for a new version. Check your connection and try again." });
        return false;
      }
    },
    async install() {
      if (!found || state.state !== "available") return;
      const { version } = found;
      let size = 0;
      let got = 0;
      set({ state: "installing", version });
      try {
        await found.downloadAndInstall((e) => {
          if (e.event === "Started") size = e.data.contentLength ?? 0;
          if (e.event !== "Progress" || !size) return;
          const before = Math.floor((got / size) * 100);
          got += e.data.chunkLength;
          const percent = Math.min(100, Math.floor((got / size) * 100));
          if (percent !== before) set({ state: "installing", version, percent });
        }, { timeout: 30 * 60_000 }); // the whole download, on a slow connection too
        await tools.relaunch(); // on Windows the installer has closed the app before this
      } catch (e) {
        set({ state: "failed", message: `The update was not installed: ${text(e)}` });
      }
    },
  };
}

export const updates = makeUpdates({ check, relaunch });
export const useUpdate = () => useSyncExternalStore(updates.subscribe, updates.get);

// At start, then once a day; looked at every hour, because timers stand still while the computer sleeps.
const DAY = 24 * 60 * 60_000;
export function startUpdates(wanted: () => boolean): () => void {
  if (import.meta.env.DEV) return () => {};
  let last = 0;
  const tick = () => {
    if (!wanted() || Date.now() - last < DAY) return;
    void updates.look().then((answered) => {
      if (answered) last = Date.now(); // offline: again in an hour
    });
  };
  tick();
  const timer = setInterval(tick, 60 * 60_000);
  return () => clearInterval(timer);
}

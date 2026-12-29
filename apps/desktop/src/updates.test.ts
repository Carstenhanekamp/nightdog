import type { DownloadEvent } from "@tauri-apps/plugin-updater";
import { describe, expect, it, vi } from "vitest";
import { makeUpdates, type UpdateState } from "./updates.ts";

const update = (run: (on: (e: DownloadEvent) => void) => Promise<void> = async () => {}) => ({ version: "0.2.0", downloadAndInstall: vi.fn(run) });
const watch = (u: ReturnType<typeof makeUpdates>) => {
  const seen: UpdateState[] = [];
  u.subscribe(() => seen.push(u.get()));
  return seen;
};

describe("updates", () => {
  it("finds a version and installs it only when asked", async () => {
    const found = update(async (on) => {
      on({ event: "Started", data: { contentLength: 200 } });
      on({ event: "Progress", data: { chunkLength: 100 } });
      on({ event: "Progress", data: { chunkLength: 100 } });
      on({ event: "Finished" });
    });
    const relaunch = vi.fn(async () => {});
    const u = makeUpdates({ check: async () => found, relaunch });
    expect(await u.look()).toBe(true);
    expect(u.get()).toEqual({ state: "available", version: "0.2.0" });
    expect(found.downloadAndInstall).not.toHaveBeenCalled();
    const seen = watch(u);
    await Promise.all([u.install(), u.install()]); // a double click
    expect(found.downloadAndInstall).toHaveBeenCalledTimes(1);
    expect(seen.map((s) => ("percent" in s ? s.percent : s.state))).toEqual(["installing", 50, 100]);
    expect(relaunch).toHaveBeenCalledTimes(1);
  });

  it("is silent about a failed automatic look, and not after a click", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const u = makeUpdates({ check: () => Promise.reject("offline"), relaunch: async () => {} });
    expect(await u.look()).toBe(false); // so it is tried again in an hour
    expect(u.get()).toEqual({ state: "idle" });
    await u.look(true);
    expect(u.get()).toMatchObject({ state: "failed" });
  });

  it("does not restart after a refused update, and can look again", async () => {
    const relaunch = vi.fn(async () => {});
    const u = makeUpdates({ check: async () => update(() => Promise.reject("signature verification failed")), relaunch });
    await u.look(true);
    await u.install();
    expect(u.get()).toEqual({ state: "failed", message: "The update was not installed: signature verification failed" });
    expect(relaunch).not.toHaveBeenCalled();
    await u.look(true);
    expect(u.get()).toMatchObject({ state: "available" });
  });

  it("keeps installing when an automatic look ends in between", async () => {
    let answer: (u: null) => void = () => {};
    const found = update(() => new Promise(() => {}));
    const check = vi.fn().mockResolvedValueOnce(found).mockReturnValueOnce(new Promise((r) => (answer = r)));
    const u = makeUpdates({ check, relaunch: async () => {} });
    await u.look();
    const later = u.look();
    void u.install();
    answer(null);
    await later;
    expect(u.get()).toMatchObject({ state: "installing" });
  });
});

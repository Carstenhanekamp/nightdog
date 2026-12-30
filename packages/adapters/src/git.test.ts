import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { cloneRepo } from "./clone.ts";
import { cloneError, createBranch, fetchedAt, fetchRemote, getLatest, readBranchDiff, readGit, readSwitch, repoName, repoUrl, switchBranch, updateFolder } from "./git.ts";

describe("repoUrl and repoName", () => {
  it("accepts https, ssh and scp-style URLs, and turns host/owner/repo into https", () => {
    expect(repoUrl(" https://github.com/acme/site.git ")).toBe("https://github.com/acme/site.git");
    expect(repoUrl("ssh://git@gitlab.com/acme/site")).toBe("ssh://git@gitlab.com/acme/site");
    expect(repoUrl("git@github.com:acme/site.git")).toBe("git@github.com:acme/site.git");
    expect(repoUrl("github.com/acme/site")).toBe("https://github.com/acme/site");
  });

  it("refuses empty input, options, spaces and plain words", () => {
    expect(() => repoUrl("  ")).toThrow("Enter the URL");
    for (const bad of ["--upload-pack=touch x", "https://github.com/acme/my site", "site", "https://github.com", "ext::sh -c x"]) expect(() => repoUrl(bad), bad).toThrow("Not a valid repository URL");
  });

  it("names the folder after the last part of the URL", () => {
    expect(repoName("https://github.com/acme/site.git")).toBe("site");
    expect(repoName("git@github.com:acme/site.git/")).toBe("site");
    expect(repoName("git@host:site")).toBe("site");
    expect(() => repoName("https://github.com/acme/..")).toThrow();
  });

  it("drops a query or fragment, and never lets the name leave the chosen folder", () => {
    expect(repoUrl("https://github.com/acme/site?tab=readme#top")).toBe("https://github.com/acme/site");
    expect(repoName(repoUrl("https://github.com/acme/site.git#readme"))).toBe("site");
    expect(repoName(repoUrl("https://evil.example/o/..\\..\\pwn"))).toBe("pwn"); // backslashes split like slashes
    for (const bad of ["https://evil.example/o/a\\..", "https://evil.example/o/..", "https://evil.example/o/a|b", "https://evil.example/o/a."])
      expect(() => repoName(repoUrl(bad)), bad).toThrow("No folder name");
  });

  it("maps git's errors to one line", () => {
    expect(cloneError("git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.", "site")).toMatch(/^No access/);
    expect(cloneError("fatal: could not read Username for 'https://github.com': terminal prompts disabled", "site")).toMatch(/^No access/);
    expect(cloneError("Host key verification failed.\nfatal: Could not read from remote repository.", "site")).toMatch(/not yet known on this computer/);
    expect(cloneError("fatal: unable to access 'https://x.invalid/a/b/': Could not resolve host: x.invalid", "b")).toMatch(/not reachable/);
    expect(cloneError("fatal: destination path '/tmp/site' already exists and is not an empty directory.", "site")).toBe("The folder site already exists and is not empty. Choose another folder.");
    expect(cloneError("fatal: something else", "site")).toBe("something else");
  });
});

describe("cloneRepo", () => {
  const dir = mkdtempSync(join(tmpdir(), "nightdog-clone-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe" });
  // A bare repository with one commit stands in for GitHub.
  const work = join(dir, "work");
  mkdirSync(work);
  git(work, "init", "-q", "-b", "main");
  writeFileSync(join(work, "package.json"), '{"name":"site"}');
  git(work, "add", ".");
  git(work, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "first");
  git(dir, "clone", "-q", "--bare", work, "site.git");
  const origin = pathToFileURL(join(dir, "site.git")).href;

  it("clones into a new folder named after the repository", async () => {
    const parent = join(dir, "a");
    mkdirSync(parent);
    const dest = await cloneRepo(origin, parent);
    expect(dest).toBe(join(parent, "site"));
    expect(readFileSync(join(dest, "package.json"), "utf8")).toContain('"site"');
  });

  it("says when the folder exists, and when the repository cannot be reached", async () => {
    const parent = join(dir, "b");
    mkdirSync(join(parent, "site"), { recursive: true });
    writeFileSync(join(parent, "site", "x"), "");
    await expect(cloneRepo(origin, parent)).rejects.toThrow("The folder site already exists");
    await expect(cloneRepo(pathToFileURL(join(dir, "missing.git")).href, parent)).rejects.toThrow(/^No access/);
  });

  it("knows when the last fetch reached the remote", async () => {
    const parent = join(dir, "c");
    mkdirSync(parent);
    const dest = await cloneRepo(origin, parent);
    expect(await fetchedAt(join(dir, "work"))).toBeUndefined(); // never fetched
    const before = Date.now() - 1000;
    await fetchRemote(dest);
    expect(await fetchedAt(dest)).toBeGreaterThan(before);
  });

  it("needs a full folder path", async () => {
    await expect(cloneRepo(origin, "relative")).rejects.toThrow("Not a full folder path");
  });
});

describe("updateFolder and readBranchDiff", () => {
  const dir = mkdtempSync(join(tmpdir(), "nightdog-update-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, stdio: "pipe" }).toString().trim();
  const commit = (cwd: string, name: string, text = name) => (writeFileSync(join(cwd, name), text), git(cwd, "add", "."), git(cwd, "commit", "-qm", name));
  const [work, mine] = [join(dir, "work"), join(dir, "mine")];
  mkdirSync(work);
  git(work, "init", "-q", "-b", "main");
  commit(work, "a.txt");
  git(dir, "clone", "-q", work, mine);
  const head = () => git(mine, "rev-parse", "HEAD");

  it("adds the new commits, and changes nothing when something of the user is in the way", async () => {
    commit(work, "b.txt");
    const before = head();
    const stays = async (why: RegExp) => {
      await expect(updateFolder(mine, "main")).rejects.toThrow(why);
      expect(head()).toBe(before);
    };
    // A changed file that the update changes too: it stops, also with autostash on in the user's Git.
    commit(work, "a.txt", "new text");
    git(mine, "config", "merge.autostash", "true");
    writeFileSync(join(mine, "a.txt"), "my own text");
    for (const add of [false, true]) {
      if (add) git(mine, "add", "a.txt");
      await stays(/in the way: a\.txt/);
      expect(readFileSync(join(mine, "a.txt"), "utf8")).toBe("my own text");
    }
    git(mine, "checkout", "-q", "HEAD", "a.txt");

    writeFileSync(join(mine, "b.txt"), "my own file"); // not in Git, and the update has one with this name
    await stays(/in the way: b\.txt/);
    expect(readFileSync(join(mine, "b.txt"), "utf8")).toBe("my own file");
    // Git writes over an ignored file by default: often the only copy of the user's keys.
    writeFileSync(join(mine, ".git", "info", "exclude"), "b.txt\n");
    await stays(/in the way: b\.txt/);
    expect(readFileSync(join(mine, "b.txt"), "utf8")).toBe("my own file");
    rmSync(join(mine, "b.txt"));

    git(mine, "switch", "-qc", "other");
    await stays(/on branch other/);
    git(mine, "switch", "-q", "main");

    expect(await updateFolder(mine, "main")).toBe(2);
    expect(readFileSync(join(mine, "b.txt"), "utf8")).toBe("b.txt");

    // Changes in other files stay as they are, staged or not.
    for (const add of [false, true]) {
      writeFileSync(join(mine, "a.txt"), "a rule of my own");
      if (add) git(mine, "add", "a.txt");
      commit(work, `d${add}.txt`);
      expect(await updateFolder(mine, "main")).toBe(1);
      expect(readFileSync(join(mine, "a.txt"), "utf8")).toBe("a rule of my own");
    }
    git(mine, "checkout", "-q", "HEAD", "a.txt");
    expect(await updateFolder(mine, "main")).toBe(0);

    commit(mine, "own.txt");
    commit(work, "c.txt");
    const own = head();
    await expect(updateFolder(mine, "main")).rejects.toThrow(/1 commit of its own/);
    expect(head()).toBe(own);
  });

  it("gets the latest into the folder, and only fetches when that cannot be done safely (decision 0130)", async () => {
    const copy = join(dir, "copy");
    git(dir, "clone", "-q", work, copy);
    const at = (ref: string) => git(copy, "rev-parse", ref);
    expect(await getLatest(copy, "main")).toEqual({ came: 0 });

    commit(work, "e.txt");
    expect(await getLatest(copy, "main")).toEqual({ came: 1 });
    expect(at("HEAD")).toBe(git(work, "rev-parse", "main"));

    // On a branch of its own: the folder stays where it is, and nothing is reported.
    git(copy, "switch", "-qc", "busy");
    const before = at("HEAD");
    commit(work, "f.txt");
    expect(await getLatest(copy, "main")).toEqual({ came: 0 });
    expect(at("HEAD")).toBe(before);
    expect(at("origin/main")).toBe(git(work, "rev-parse", "main"));
    git(copy, "switch", "-q", "main");

    // A file of the user in the way: fetched, not updated, and it says which file.
    writeFileSync(join(copy, "f.txt"), "my own file");
    const kept = await getLatest(copy, "main");
    expect(kept).toMatchObject({ came: 0, kept: expect.stringMatching(/in the way: f\.txt/) });
    expect(readFileSync(join(copy, "f.txt"), "utf8")).toBe("my own file");
    rmSync(join(copy, "f.txt"));

    // The remote is gone: that is an error, as before.
    git(copy, "remote", "set-url", "origin", join(dir, "nowhere"));
    await expect(getLatest(copy, "main")).rejects.toThrow();
  });

  it("shows only the work of the branch, also when main went on", async () => {
    git(work, "switch", "-qc", "fix", "HEAD~1");
    commit(work, "fix.txt", "one\ntwo\n");
    const d = await readBranchDiff(work, "main", "fix");
    expect(d.files).toEqual([{ path: "fix.txt", added: 2, removed: 0 }]);
    expect(d.text).toContain("+two");
    await expect(readBranchDiff(work, "main", "gone")).rejects.toThrow(/not on this computer/);
    await expect(readBranchDiff(work, "main", "--output=x")).rejects.toThrow(/not on this computer/);
  });
});

describe("readGit's default branch", () => {
  const dir = mkdtempSync(join(tmpdir(), "nightdog-base-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, stdio: "pipe" }).toString().trim();
  // GitHub's default was "old" when the folder was cloned, and is "development" now.
  const work = join(dir, "work");
  mkdirSync(work);
  git(work, "init", "-q", "-b", "old");
  git(work, "commit", "-q", "--allow-empty", "-m", "first");
  git(work, "branch", "development");
  git(dir, "clone", "-q", "--bare", work, "site.git");
  git(dir, "clone", "-q", join(dir, "site.git"), "folder");
  const folder = join(dir, "folder");
  git(join(dir, "site.git"), "symbolic-ref", "HEAD", "refs/heads/development");

  it("asks the remote, not the origin/HEAD of the clone, also for a branch that is only on the remote", async () => {
    expect(git(folder, "symbolic-ref", "--short", "refs/remotes/origin/HEAD")).toBe("origin/old"); // stale
    const local = await readGit(folder);
    expect(local?.defaultBranch).toBe("development");
    expect(local?.branches[0]).toMatchObject({ name: "development", current: false });
  });

  it("takes the base a project names, when that branch exists", async () => {
    mkdirSync(join(folder, ".nightdog"));
    writeFileSync(join(folder, ".nightdog", "config.json"), '{"base":"old"}');
    expect((await readGit(folder))?.defaultBranch).toBe("old");
    writeFileSync(join(folder, ".nightdog", "config.json"), '{"base":"gone"}');
    expect((await readGit(folder))?.defaultBranch).toBe("development");
  });
});

describe("switchBranch (plan 0089)", () => {
  const dir = mkdtempSync(join(tmpdir(), "nightdog-switch-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, stdio: "pipe" }).toString().trim();
  const put = (cwd: string, name: string, text: string) => writeFileSync(join(cwd, name), text);
  const commit = (cwd: string, name: string, text = name) => (put(cwd, name, text), git(cwd, "add", "-f", "."), git(cwd, "commit", "-qm", name));
  const read = (cwd: string, name: string) => readFileSync(join(cwd, name), "utf8");
  // main; `feature` has another page.txt, a lockfile and its own .env.local; `noweb` has no folder web.
  const start = (name: string) => {
    const [work, mine] = [join(dir, name, "work"), join(dir, name, "mine")];
    mkdirSync(join(work, "web"), { recursive: true });
    git(work, "init", "-q", "-b", "main");
    put(work, "other.txt", "1");
    put(work, "web/page.txt", "1");
    commit(work, ".gitignore", ".env.local\n");
    git(work, "switch", "-qc", "feature");
    put(work, "web/page.txt", "2");
    put(work, "pnpm-lock.yaml", "lock");
    commit(work, ".env.local", "SHARED");
    git(work, "switch", "-q", "main");
    git(work, "switch", "-qc", "noweb");
    git(work, "rm", "-rq", "web");
    git(work, "commit", "-qm", "noweb");
    git(work, "switch", "-q", "main");
    git(dir, "clone", "-q", work, mine);
    return { work, mine, on: () => git(mine, "branch", "--show-current") };
  };

  it("gets a branch that is only on GitHub, with its newest commit, and takes changes along", async () => {
    const { work, mine, on } = start("remote");
    put(mine, "other.txt", "my own");
    put(mine, "new file.txt", "new");
    git(work, "switch", "-q", "feature");
    commit(work, "later.txt"); // after the clone
    expect(await readSwitch(mine, "feature")).toMatchObject({ changed: ["other.txt", "new file.txt"], install: "pnpm install" });
    expect(await switchBranch(mine, "feature")).toEqual({ install: "pnpm install" });
    expect([on(), read(mine, "other.txt"), read(mine, "new file.txt"), read(mine, "later.txt")]).toEqual(["feature", "my own", "new", "later.txt"]);
    expect(git(mine, "rev-parse", "--abbrev-ref", "@{u}")).toBe("origin/feature");

    // Back to a main that is behind GitHub: the new commits come in too.
    git(work, "switch", "-q", "main");
    commit(work, "main2.txt");
    expect(await switchBranch(mine, "main")).toEqual({}); // no lockfile there
    expect([on(), read(mine, "main2.txt"), read(mine, "other.txt")]).toEqual(["main", "main2.txt", "my own"]);
    await expect(switchBranch(mine, "main")).rejects.toThrow("already on main");
  });

  it("changes nothing when a changed, new or ignored file is in the way, also for New branch", async () => {
    const { mine, on } = start("way");
    for (const [file, text] of [["web/page.txt", "mine"], ["pnpm-lock.yaml", "mine"], [".env.local", "MY KEYS"]]) {
      put(mine, file, text);
      await expect(switchBranch(mine, "feature")).rejects.toThrow(`in the way: ${file}. Nothing changed`);
      await expect(createBranch(mine, "fresh", "origin/feature")).rejects.toThrow(`in the way: ${file}. Nothing changed`);
      expect([on(), read(mine, file), git(mine, "branch", "--format=%(refname:short)")]).toEqual(["main", text, "main"]);
      git(mine, "clean", "-fdxq");
      git(mine, "checkout", "-q", "--", ".");
    }
  });

  it("switches but keeps the older commits when the newer ones cannot be added", async () => {
    const { work, mine, on } = start("kept");
    git(mine, "switch", "-qc", "side");
    commit(work, "own.txt");
    put(mine, "own.txt", "mine");
    expect((await switchBranch(mine, "main")).kept).toMatch(/^1 newer commit on GitHub is not in your folder\. Files of your own are in the way: own\.txt\. Commit or move them first\.$/);
    expect([on(), read(mine, "own.txt")]).toEqual(["main", "mine"]);
    rmSync(join(mine, "own.txt"));
    commit(mine, "local.txt");
    git(mine, "switch", "-q", "side");
    expect((await switchBranch(mine, "main")).kept).toMatch(/main also has commits of its own here/);
  });

  it("says why a switch cannot be done", async () => {
    const { mine, on } = start("why");
    const blocked = async (name: string, why: string | RegExp, root = mine) => {
      const before = [on(), git(mine, "rev-parse", "HEAD")];
      expect((await readSwitch(root, name)).blocked).toMatch(why);
      await expect(switchBranch(root, name)).rejects.toThrow(why);
      expect([on(), git(mine, "rev-parse", "HEAD")]).toEqual(before);
    };
    for (const name of ["", "-f", "gone", "main@{0}", "main~0"]) await expect(switchBranch(mine, name)).rejects.toThrow("There is no branch");
    await blocked("noweb", "does not have the folder web", join(mine, "web"));

    git(mine, "worktree", "add", "-q", "../other", "feature");
    await blocked("feature", /already open in .*other/);
    rmSync(join(mine, "..", "other"), { recursive: true }); // removed by hand: Git still counts it
    await switchBranch(mine, "feature");
    await switchBranch(mine, "main");

    git(mine, "switch", "-q", "--detach");
    commit(mine, "loose.txt");
    await blocked("main", "1 commit that is on no branch");
    await expect(createBranch(mine, "fresh", "main")).rejects.toThrow("1 commit that is on no branch");
    git(mine, "switch", "-qc", "my-work");

    commit(mine, "web/page.txt", "3");
    expect(() => git(mine, "merge", "feature")).toThrow();
    await blocked("main", "half done");
  });

  it("works without a connection and without GitHub", async () => {
    const { work, mine, on } = start("offline");
    rmSync(work, { recursive: true });
    await switchBranch(mine, "feature");
    git(mine, "remote", "remove", "origin");
    await switchBranch(mine, "main");
    expect(on()).toBe("main");
  });
});

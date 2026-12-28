import { execFileSync, spawn } from "node:child_process";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

// scripts/save-pages.sh, driven in a temporary clone with a fake pnpm standing in for the job it starts.

const SCRIPT = new URL("../scripts/save-pages.sh", import.meta.url).pathname;

const made: string[] = [];
afterEach(async () => {
  await Promise.all(made.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function clone(prints: string, exits: number) {
  const dir = await mkdtemp(join(tmpdir(), "kc-save-"));
  made.push(dir);
  const state = join(dir, "state", "kc-this-week");
  for (const path of [join(dir, "scripts"), join(dir, "bin"), state]) await mkdir(path, { recursive: true });
  await copyFile(SCRIPT, join(dir, "scripts", "save-pages.sh"));
  await writeFile(join(dir, "bin", "pnpm"), `#!/usr/bin/env bash\nprintf '%b' "${prints}"\nexit ${exits}\n`);
  await chmod(join(dir, "bin", "pnpm"), 0o755);
  const run = () => {
    try {
      execFileSync("bash", [join(dir, "scripts", "save-pages.sh")], {
        env: { ...process.env, PATH: `${join(dir, "bin")}:${process.env.PATH}`, XDG_STATE_HOME: join(dir, "state") },
        stdio: "pipe",
      });
      return 0;
    } catch (error) {
      return (error as { status: number }).status;
    }
  };
  return { run, state, log: () => readFile(join(state, "save-pages.log"), "utf8") };
}

describe("the daily page saving's script", () => {
  it("logs each line under its minute, and exits 1 when a page was not saved", async () => {
    const good = await clone("saved a\\nsaved b\\n", 0);
    expect(good.run()).toBe(0);
    expect(await good.log()).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2} saved a\n\d{4}-\d{2}-\d{2}T\d{2}:\d{2} saved b\n$/);

    const bad = await clone("not saved a: HTTP 503\\n", 1);
    expect(bad.run()).toBe(1);
    expect(await bad.log()).toContain(" not saved a: HTTP 503\n");

    const silent = await clone("", 1);
    expect(silent.run()).toBe(1);
    expect(await silent.log()).toContain("without a word");
  });

  it("sits out a day a run holds the lock", async () => {
    const c = await clone("saved a\\n", 0);
    const holder = spawn("flock", [join(c.state, "run.lock"), "sh", "-c", "echo held; exec sleep 30"], { stdio: ["ignore", "pipe", "ignore"], detached: true });
    try {
      await once(holder.stdout, "data");
      expect(c.run()).toBe(1);
      expect(await c.log()).toContain("not saved: a run holds the lock");
    } finally {
      process.kill(-holder.pid!, "SIGKILL");
    }
  });
});

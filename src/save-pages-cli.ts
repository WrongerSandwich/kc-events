/**
 * The daily page-saving job's process (`scripts/save-pages.sh`): reads the config and the clone's dataset, saves the
 * day's pages (`saved-pages.ts`), and prints a line for each. Exits 1 when a page could not be saved.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import { createFetcher } from "./adapters/fetcher.js";
import { systemClock } from "./adapters/system.js";
import { parseConfig } from "./config.js";
import { parseDataset } from "./dataset.js";
import { savedPagesDir, savePages } from "./saved-pages.js";
import { toLocalDate } from "./time.js";

async function main() {
  const root = process.cwd();
  const config = parseConfig(parseYaml(await readFile(join(root, "research.config.yaml"), "utf8")) ?? {});
  const { events } = parseDataset(JSON.parse(await readFile(join(root, "data", "events.json"), "utf8")), config);
  const { lines, problems } = await savePages({
    dir: savedPagesDir(process.env),
    events,
    config,
    today: toLocalDate(systemClock.now(), config.timezone),
    fetcher: createFetcher({ hostPauseSeconds: config.hostPauseSeconds }),
  });
  for (const line of lines) console.log(line);
  if (problems > 0) process.exitCode = 1;
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

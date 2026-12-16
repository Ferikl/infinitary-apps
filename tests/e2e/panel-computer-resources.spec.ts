import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, statfsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { joinHome } from "../../src/core/helper/join";
import { hostEnv } from "../../src/core/hostEnv";
import { captainTurn, renderWake } from "../../src/core/orchestrator/wakes";
import type { PanelComputerResourceReading } from "../../src/shared/personal/contracts";
import { RUNS_ON_THIS_MAC } from "../../src/shared/repos";
import { scratchDir } from "../helpers/scratchDirs";
import { seedAccountAuth, seedAccountRegistry, seedAccountStore } from "./accountFixtures";
import { waitForFirstmateIdle } from "./crew";
import { panelBody } from "./frames";
import { FIRST_CONTACT_TIMEOUT_MS } from "./helperContact";
import { type LaunchedApp, launchApp } from "./launch";
import { MOCK_PROVIDER_ID, mockModelsJson } from "./mockModels";
import { seedPersonalWorkspace } from "./personalFixtures";
import { regionShot } from "./pictures";
import { promptInput } from "./prompt";
import { served } from "./providerRequest";
import { seedQuotaFixture } from "./quotaFixtures";
import { endRunWork, ME, user, work } from "./runWork";
import { readSavedData } from "./savedData";
import {
  RESOURCE_USE_MARKER,
  RESOURCE_USE_READY,
  RESOURCE_USE_RELEASE,
  resourceUse,
} from "./scenarios/resourceUse";
import { starterFor } from "./starters";
import { pressWindowKey, typeInto } from "./windowKeys";
import { seedWorkModelCatalog } from "./workFixtures";

/**
 * Issue #490: a person's own panel shows each computer's swap, disks and
 * tasks from the one `computers.resources` read (docs/personal-panels.md).
 *
 * Fixture: the computer-use panel (tests/fixtures/panel-cards/) in the built
 * app, and a second built app running work for it, joined as another user of
 * this computer. Each runs one real Node job that holds resident bytes until
 * its release file arrives. Every figure is the system's own.
 * Signal: what the panel's page was handed, and the rows it drew from it.
 * Prerequisites: the hermetic desktop launcher on macOS or Linux, and Xvfb
 * for the work app on Linux. No account, sign-in or other computer.
 */

const PANEL = "computer-use";
const FIXTURE = join(process.cwd(), "tests", "fixtures", "panel-cards", PANEL);
const GROK = starterFor("xai", "medium");
/** The sampler reads every two seconds while work runs, and misses a disk in some readings. */
const SAMPLED = { timeout: 60_000 };
/** The job's own buffer, which its resident bytes can never be under. */
const JOB_BYTES = 4 * 1024 * 1024;

/** Every key a panel may be handed, by the object that holds it. */
const PANEL_KEYS = {
  reading: ["status", "ageMs", "memoryUsedBytes", "observation"],
  observation: ["status", "epoch", "sequence", "sampleMs", "cpu", "memory", "disk", "tasks"],
  cpu: ["logicalCpus", "idleFraction"],
  memory: ["totalBytes", "memoryPressure", "swapUsedBytes", "swapTotalBytes"],
  disk: ["incomplete", "volumes"],
  volume: ["id", "freeBytes", "totalBytes", "state"],
  task: ["taskId", "processCount", "residentBytes", "cpuCores"],
} as const;

type Fresh = Extract<PanelComputerResourceReading, { status: "fresh" }>;

const apps: LaunchedApp[] = [];
/** Working copies whose job still waits, so a failed test leaves no job behind. */
const waiting = new Set<string>();
test.afterEach(async () => {
  for (const copy of waiting) writeFileSync(join(copy, RESOURCE_USE_RELEASE), "done");
  waiting.clear();
  await endRunWork();
  for (const app of apps.splice(0)) await app.close();
});

/** The crew's one account, in the home's or the work app's data folder: the stand-in answers it. */
function seedGrokKey(dir: string): void {
  seedAccountStore(dir, "xai", "acct_crew");
  seedAccountAuth(dir, "xai", "acct_crew", { xai: { type: "api_key", key: "disposable-key" } });
  seedAccountRegistry(dir, [
    {
      id: "acct_crew",
      providerId: "xai",
      kind: "api_key",
      label: "Crew",
      enabled: true,
      createdAt: 1,
    },
  ]);
}

function grokModels(port: number): string {
  const config = JSON.parse(mockModelsJson(port));
  config.providers.xai = {
    ...config.providers[MOCK_PROVIDER_ID],
    models: [{ id: GROK, name: "Mock Grok", input: ["text", "image"] }],
  };
  return JSON.stringify(config);
}

/** A project where it lives, a bare repository on this disk, and the home's clone of it. */
function projectWithOrigin(): string {
  const root = scratchDir("infinitary-e2e-panel-use-project-");
  const origin = join(root, "origin.git");
  const git = (cwd: string, args: string[]) => execFileSync("git", args, { cwd, env: hostEnv() });
  git(root, ["init", "--quiet", "--bare", "--initial-branch=main", origin]);
  const website = join(root, "website");
  git(root, ["clone", "--quiet", origin, website]);
  writeFileSync(join(website, "README.md"), "# website\n");
  git(website, ["add", "-A"]);
  git(website, ["-c", "user.name=E2E", "-c", "user.email=e2e@localhost", "commit", "-qm", "start"]);
  git(website, ["push", "--quiet", "origin", "HEAD:main"]);
  return website;
}

async function homeWithPanel(): Promise<LaunchedApp> {
  const userDataDir = scratchDir("infinitary-e2e-panel-use-home-");
  seedGrokKey(userDataDir);
  seedPersonalWorkspace(userDataDir, FIXTURE, PANEL);
  const quota = join(userDataDir, "quota");
  const generatedAt = new Date().toISOString();
  seedQuotaFixture(
    quota,
    { generatedAt, providers: [] },
    {
      generatedAt,
      models: [{ provider: "grok", id: GROK, label: "Mock Grok", effectivePercentRemaining: 80 }],
    },
  );
  const app = await launchApp({
    userDataDir,
    withMockProvider: true,
    scenarios: [resourceUse],
    modelsJson: grokModels,
    env: { INFINITARY_QUOTA_FIXTURE_DIR: quota },
  });
  apps.push(app);
  return app;
}

/** The built app running work for this home, as its own process with its own folders. */
async function workComputer(app: LaunchedApp): Promise<{ deviceId: string; dataDir: string }> {
  const port = app.mockProvider?.port;
  if (!port) throw new Error("The stand-in provider did not start.");
  const worker = user();
  seedGrokKey(worker.dataDir);
  seedWorkModelCatalog(worker.dataDir, grokModels(port));
  const invite = await app.page.evaluate(() => window.infinitary.devices.invite({ kind: "work" }));
  const joined = await joinHome({
    text: invite.link,
    dataDir: worker.dataDir,
    io: { say: () => {}, ask: async () => "yes" },
    device: { name: "Studio Mac", user: { name: "builder", uid: ME.uid + 1000 } },
    timeoutMs: 5_000,
  });
  if (!joined.ok) throw new Error(joined.reason);
  const { deviceId } = joined.grant;
  work(["run"], worker.env);
  await expect
    .poll(
      async () =>
        (await app.page.evaluate(() => window.infinitary.devices.list())).find(
          (device) => device.id === deviceId,
        )?.inReach,
      { timeout: FIRST_CONTACT_TIMEOUT_MS + 30_000 },
    )
    .toBe(true);
  return { deviceId, dataDir: worker.dataDir };
}

/** Starts a task whose job runs on `computer`, and waits for that job; its working copy ends it. */
async function startJob(
  app: LaunchedApp,
  repoId: string,
  computer: string,
  copyOf: (taskId: string) => string | null,
): Promise<{ id: string; release: () => void }> {
  if (!app.mockProvider) throw new Error("Asking needs the stand-in provider.");
  const { page } = app;
  const title = `Job on ${computer}`;
  const words = `${title}: ${RESOURCE_USE_MARKER}`;
  await waitForFirstmateIdle(page);
  const answer = app.mockProvider.scriptFirstmateTurn(
    served({ kind: "user", origin: "captain", body: renderWake(captainTurn(words, false)) }),
    [
      {
        name: "spawn_crewmate",
        args: {
          title,
          goal: words,
          user_words: words,
          repo_id: repoId,
          shape: {
            kind: "fix",
            skipped_plan_because: "One bounded background job",
            runs_on_ask: computer,
          },
        },
      },
    ],
  );
  const input = promptInput(page);
  await pressWindowKey(app.app, "l", ["meta"]);
  await expect(input).toBeFocused();
  await typeInto(input, words);
  await input.press("Enter");
  await expect
    .poll(answer.outcome, { timeout: 30_000 })
    .toMatchObject({ state: "closed", results: [expect.any(String)] });
  const { tasks } = await page.evaluate(() => window.infinitary.tasks.board());
  const id = tasks.find((task) => task.title === title)?.id;
  if (!id) throw new Error(`No task "${title}" was started`);
  let copy: string | null = null;
  await expect
    .poll(
      () => {
        copy = copyOf(id);
        return copy !== null && existsSync(join(copy, RESOURCE_USE_READY));
      },
      { timeout: 90_000 },
    )
    .toBe(true);
  const jobCopy = copy as unknown as string;
  waiting.add(jobCopy);
  return {
    id,
    release: () => {
      writeFileSync(join(jobCopy, RESOURCE_USE_RELEASE), "done");
      waiting.delete(jobCopy);
    },
  };
}

const panel = (app: LaunchedApp) => app.page.locator(`[data-side-panel="${PANEL}"]`);

/** What the panel's page was handed for one computer, once it is fresh. */
async function handed(app: LaunchedApp, computer: string): Promise<Fresh | null> {
  const section = panelBody(app.page, PANEL).locator(`[data-use-computer="${computer}"]`);
  const text = await section.getAttribute("data-use-reading");
  const reading = JSON.parse(text ?? "null") as PanelComputerResourceReading | null;
  return reading?.status === "fresh" ? reading : null;
}

const taskIds = (reading: Fresh | null) => reading?.observation.tasks?.map(({ taskId }) => taskId);

/** The first reading that also has its disks, which the sampler leaves out when it is late. */
async function wholeReading(app: LaunchedApp, computer: string, taskId: string): Promise<Fresh> {
  let whole: Fresh | null = null;
  await expect
    .poll(async () => {
      const reading = await handed(app, computer);
      const share = reading?.observation.tasks?.find((task) => task.taskId === taskId);
      if (reading?.observation.disk && (share?.residentBytes ?? 0) > JOB_BYTES) whole = reading;
      return whole !== null;
    }, SAMPLED)
    .toBe(true);
  return whole as unknown as Fresh;
}

function expectOnlyPanelFacts(reading: Fresh): void {
  const { cpu, memory, disk, tasks } = reading.observation;
  const strange = (value: object, allowed: readonly string[]) =>
    Object.keys(value).filter((key) => !allowed.includes(key));
  expect(strange(reading, PANEL_KEYS.reading)).toEqual([]);
  expect(strange(reading.observation, PANEL_KEYS.observation)).toEqual([]);
  expect(strange(cpu, PANEL_KEYS.cpu)).toEqual([]);
  expect(strange(memory, PANEL_KEYS.memory)).toEqual([]);
  expect(strange(disk ?? {}, PANEL_KEYS.disk)).toEqual([]);
  for (const volume of disk?.volumes ?? []) expect(strange(volume, PANEL_KEYS.volume)).toEqual([]);
  for (const task of tasks ?? []) expect(strange(task, PANEL_KEYS.task)).toEqual([]);
  // Every path on macOS and Linux holds one.
  expect(JSON.stringify(reading)).not.toContain("/");
}

/** What the system says of itself, read here and not through the app. */
function systemSwapTotal(): number {
  if (process.platform === "darwin") {
    const text = execFileSync("/usr/sbin/sysctl", ["-n", "vm.swapusage"], {
      encoding: "utf8",
      env: hostEnv(),
    });
    return Math.round(Number(/total = ([\d.]+)M/.exec(text)?.[1]) * 1024 ** 2);
  }
  const kib = /^SwapTotal:\s+(\d+) kB$/m.exec(readFileSync("/proc/meminfo", "utf8"))?.[1];
  return Number(kib) * 1024;
}

function diskTotal(dir: string): number {
  const { blocks, bsize } = statfsSync(dir);
  return blocks * bsize;
}

test("a panel shows each computer's own swap, disks and tasks, and a task leaves when its job ends", async () => {
  test.setTimeout(300_000);
  const app = await homeWithPanel();
  const { deviceId, dataDir } = await workComputer(app);
  const repo = await app.page.evaluate(async (path) => {
    const result = await window.infinitary.repos.setup({ kind: "adopt", path, name: "website" });
    await window.infinitary.repos.configure(result.repo.id, {
      placementRequirements: { profile: "conversation" },
    });
    return result.repo;
  }, projectWithOrigin());

  const there = await startJob(app, repo.id, deviceId, (id) => join(dataDir, "worktrees", id));
  const here = await startJob(app, repo.id, RUNS_ON_THIS_MAC, (id) =>
    readSavedData(
      app.userDataDir,
      (db) =>
        (
          db.prepare("SELECT worktree_dir AS dir FROM tasks WHERE id = ?").get(id) as
            | { dir: string | null }
            | undefined
        )?.dir ?? null,
    ),
  );

  const computers = [
    { row: "home", job: here, folder: app.userDataDir },
    { row: deviceId, job: there, folder: dataDir },
  ];
  const kept: Record<string, Fresh> = {};
  for (const { row, job, folder } of computers) {
    const reading = await wholeReading(app, row, job.id);
    kept[row === "home" ? "home" : "paired"] = reading;
    const { memory, disk } = reading.observation;
    // macOS grows swap as it needs, so one panel reading and one of the system's can straddle it.
    await expect
      .poll(async () => {
        const total = (await handed(app, row))?.observation.memory.swapTotalBytes;
        return total === systemSwapTotal();
      }, SAMPLED)
      .toBe(true);
    expect(memory.swapUsedBytes).toBeGreaterThanOrEqual(0);
    expect(memory.swapUsedBytes).toBeLessThanOrEqual(memory.swapTotalBytes ?? -1);
    expect(disk?.volumes.map(({ totalBytes }) => totalBytes)).toContain(
      diskTotal(realpathSync(folder)),
    );
    expect(taskIds(reading)).toEqual([job.id]);
    expectOnlyPanelFacts(reading);
    const section = panelBody(app.page, PANEL).locator(`[data-use-computer="${row}"]`);
    await expect(section.locator("[data-use-task]")).toHaveAttribute("data-use-task", job.id);
    await expect(section.locator("[data-use-disk]").first()).toBeVisible(SAMPLED);
  }
  await test.info().attach("panel-readings.json", {
    body: JSON.stringify(kept, null, 2),
    contentType: "application/json",
  });
  await expect(panel(app)).toBeVisible();
  await regionShot(panel(app), test.info().outputPath("panel-both-computers.png"));

  there.release();
  await expect.poll(async () => taskIds(await handed(app, deviceId)), SAMPLED).toEqual([]);
  expect(taskIds(await handed(app, "home"))).toEqual([here.id]);
  here.release();
  await expect.poll(async () => taskIds(await handed(app, "home")), SAMPLED).toEqual([]);
  await regionShot(panel(app), test.info().outputPath("panel-jobs-ended.png"));
});

test("a failed swap read leaves both figures out of a fresh reading until it works again", async () => {
  test.skip(process.platform !== "linux", "fails the read Linux keeps swap in");
  test.setTimeout(150_000);
  const app = await homeWithPanel();
  const swap = async () => {
    const reading = await handed(app, "home");
    return reading && Object.keys(reading.observation.memory).filter((key) => /swap/.test(key));
  };
  await expect.poll(swap, SAMPLED).toEqual(["swapUsedBytes", "swapTotalBytes"]);

  // The system's read fails, never the app's answer about it.
  await app.app.evaluate(() => {
    const files = process.getBuiltinModule("node:fs/promises");
    const real = files.readFile;
    const scope = globalThis as unknown as { swapReadWorks: () => void };
    const sync = () => process.getBuiltinModule("node:module").syncBuiltinESMExports();
    files.readFile = ((path: unknown, ...rest: never[]) =>
      path === "/proc/meminfo"
        ? Promise.reject(new Error("Isolated failed swap read"))
        : (real as (...args: unknown[]) => unknown)(path, ...rest)) as typeof real;
    sync();
    scope.swapReadWorks = () => {
      files.readFile = real;
      sync();
    };
  });
  await expect.poll(swap, SAMPLED).toEqual([]);
  // The rest of the sample goes on: the disks, which its first readings miss, still arrive.
  await expect
    .poll(async () => (await handed(app, "home"))?.observation.disk?.volumes.length, SAMPLED)
    .toBeGreaterThan(0);
  expect(await swap()).toEqual([]);
  const rows = panelBody(app.page, PANEL).locator("[data-use-swap]");
  await expect(rows).toContainText("unavailable");
  await expect(rows).not.toContainText("GiB");
  await test.info().attach("unread-swap.json", {
    body: JSON.stringify(await handed(app, "home"), null, 2),
    contentType: "application/json",
  });
  await regionShot(panel(app), test.info().outputPath("panel-swap-unread.png"));

  await app.app.evaluate(() =>
    (globalThis as unknown as { swapReadWorks: () => void }).swapReadWorks(),
  );
  await expect.poll(swap, SAMPLED).toEqual(["swapUsedBytes", "swapTotalBytes"]);
});

/**
 * INF-2394: fixture ownership follows the product reader.
 * @journey-area src/core/workspace/
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { hostEnv } from "../../src/core/hostEnv";
import type { AppDatabase } from "../../src/core/storage/db";
import { scratchDir } from "../helpers/scratchDirs";

/**
 * A journey whose tasks name a fixed project id seeds its project through
 * the same `seedProject` unit tests use (INF-2417's "project row by raw SQL"
 * repair): it saves the row through the registry's one row writer,
 * `saveNewRepo`, so the row a journey reads is the one the registry saves
 * when a person adds the same project. It runs no git; a hosted project's
 * folder is completed by `seedHostedOrigins` below.
 */
export { seedProject } from "../../src/core/workspace/seedProject";

/**
 * Complete a seeded hosted project: its saved address also exists in its
 * scratch git folder, and the folder knows origin's default branch the way a
 * clone does. Without that, every merge's folder refresh is refused and
 * files a "Bring the folder up to date" task the journey never asked for
 * (INF-549, docs/task-record.md "A folder a merge left behind").
 */
export function seedHostedOrigins(db: AppDatabase, userDataDir: string): void {
  const rows = db.prepare("SELECT path, origin FROM repos WHERE origin IS NOT NULL").all() as {
    path: string;
    origin: string;
  }[];
  for (const row of rows) {
    const inside = relative(resolve(userDataDir), resolve(row.path));
    if (!inside || inside === ".." || inside.startsWith(`..${sep}`))
      throw new Error("A hosted project fixture must own a folder inside its scratch data.");
    const git = (...args: string[]) =>
      execFileSync("git", ["-C", row.path, ...args], { env: hostEnv(), stdio: "pipe" })
        .toString()
        .trim();
    if (!git("remote").split("\n").includes("origin")) {
      git("remote", "add", "origin", row.origin);
      // Dispatch fetches the real default branch through a scratch-local mirror.
      git("config", `url.${row.path}.insteadOf`, row.origin);
      // The mirror is the folder itself, so its default branch is the one checked out.
      git("fetch", "--quiet", "origin");
      git("remote", "set-head", "origin", "--auto");
    } else if (git("config", "--get", "remote.origin.url") !== row.origin)
      throw new Error("The hosted project fixture's saved address and git address disagree.");
  }
}

/**
 * A project named website where it lives, a bare repository on this disk, and
 * the home's clone of it, holding `files` beside its README. Its git reads no
 * settings of the person running the journey: `commit.gpgSign` there would
 * start their real signing program.
 */
export function projectWithOrigin(files: Record<string, string> = {}): string {
  const root = scratchDir("infinitary-e2e-project-");
  const origin = join(root, "origin.git");
  const env = hostEnv({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" });
  const git = (cwd: string, args: string[]) =>
    execFileSync("git", ["-c", "commit.gpgSign=false", ...args], { cwd, env });
  git(root, ["init", "--quiet", "--bare", "--initial-branch=main", origin]);
  const website = join(root, "website");
  git(root, ["clone", "--quiet", origin, website]);
  for (const [name, text] of Object.entries({ "README.md": "# website\n", ...files })) {
    mkdirSync(dirname(join(website, name)), { recursive: true });
    writeFileSync(join(website, name), text);
  }
  git(website, ["add", "-A"]);
  git(website, ["-c", "user.name=E2E", "-c", "user.email=e2e@localhost", "commit", "-qm", "start"]);
  git(website, ["push", "--quiet", "origin", "HEAD:main"]);
  return website;
}

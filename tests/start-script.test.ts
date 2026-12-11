import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

// The container's start script is generated inside the Dockerfile. A mistake
// in it means no server at all, so it is rebuilt here from the Dockerfile and
// run against stand-ins for `id`, `chown`, `setpriv` and `node`.

function startScript(): string {
  const dockerfile = readFileSync(join(__dirname, "..", "Dockerfile"), "utf8").replace(/\r\n/g, "\n");
  const start = dockerfile.indexOf("RUN printf '%s\\n' \\\n");
  const end = dockerfile.indexOf("> /usr/local/bin/oncomms-start");
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  const lines = dockerfile
    .slice(start, end)
    .split("\n")
    .slice(1)
    .filter((line) => line.trim() !== "")
    .map((line) => {
      const quoted = /^\s+'([^']*)' \\$/.exec(line);
      if (!quoted) throw new Error(`Unexpected line in the start script: ${line}`);
      return quoted[1];
    });
  return lines.join("\n") + "\n";
}

const script = startScript();
const hasShell = spawnSync("sh", ["-c", "exit 0"]).status === 0;
const root = mkdtempSync(join(tmpdir(), "oncomms-start-"));

afterAll(() => rmSync(root, { recursive: true, force: true }));

function stub(dir: string, name: string, body: string) {
  const file = join(dir, name);
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
}

let run = 0;

function start(env: Record<string, string>, dataDir?: (dir: string) => string) {
  const dir = join(root, `run-${run++}`);
  const bin = join(dir, "bin");
  mkdirSync(bin, { recursive: true });
  const log = join(dir, "log");
  const data = dataDir ? dataDir(dir) : join(dir, "data");

  stub(bin, "id", 'echo "${FAKE_UID:-0}"');
  stub(bin, "chown", 'echo "chown $*" >> "$LOG"\nexit "${CHOWN_EXIT:-0}"');
  stub(
    bin,
    "setpriv",
    [
      'if [ -n "$SETPRIV_FAIL" ]; then echo "setpriv: refused" >&2; exit 1; fi',
      "shift 3",
      'if [ "$1" = touch ] && [ -n "$TOUCH_FAIL" ]; then echo "touch: denied" >&2; exit 1; fi',
      "export DROPPED=1",
      'exec "$@"',
    ].join("\n"),
  );
  stub(bin, "node", 'echo "node dropped=${DROPPED:-0} home=$HOME args=$*" >> "$LOG"');

  const file = join(dir, "oncomms-start");
  writeFileSync(file, script);
  const result = spawnSync("sh", [file], {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${bin}${delimiter}${process.env.PATH ?? ""}`,
      LOG: log,
      DATA_DIR: data,
      HOME: "/root",
      ...env,
    },
  });
  const logged = existsSync(log) ? readFileSync(log, "utf8") : "";
  return { status: result.status, stderr: result.stderr, logged, data };
}

const SERVER = "args=node_modules/next/dist/bin/next start";

describe("container start script", () => {
  it("has no set -e, so a refused step cannot end the container", () => {
    expect(script.startsWith("#!/bin/sh\n")).toBe(true);
    expect(script).not.toMatch(/^\s*set -e/m);
    expect(script.trimEnd().endsWith("exec node node_modules/next/dist/bin/next start")).toBe(true);
  });

  it.skipIf(!hasShell)("drops root when the clip store was handed over and node can write to it", () => {
    const r = start({});
    expect(r.status).toBe(0);
    expect(r.logged).toContain("chown -R node:node ");
    expect(r.logged).toContain(`node dropped=1 home=/home/node ${SERVER}`);
    expect(r.stderr).toBe("");
    expect(existsSync(join(r.data, ".oncomms-write-test"))).toBe(false);
  });

  it.skipIf(!hasShell)("stays root when chown fails, even though root could be dropped", () => {
    const r = start({ CHOWN_EXIT: "1" });
    expect(r.status).toBe(0);
    expect(r.logged).toContain(`node dropped=0 home=/root ${SERVER}`);
    expect(r.logged).not.toContain("dropped=1");
    expect(r.stderr).toContain("running as root");
  });

  it.skipIf(!hasShell)("stays root when the host refuses to drop root", () => {
    const r = start({ SETPRIV_FAIL: "1" });
    expect(r.status).toBe(0);
    expect(r.logged).toContain(`node dropped=0 home=/root ${SERVER}`);
    expect(r.stderr).toContain("running as root");
  });

  it.skipIf(!hasShell)("stays root when node cannot write to the clip store", () => {
    const r = start({ TOUCH_FAIL: "1" });
    expect(r.status).toBe(0);
    expect(r.logged).toContain(`node dropped=0 home=/root ${SERVER}`);
    expect(r.stderr).toContain("running as root");
  });

  it.skipIf(!hasShell)("still starts the server when the clip store cannot be created", () => {
    const r = start({}, (dir) => {
      writeFileSync(join(dir, "blocker"), "");
      return join(dir, "blocker", "data");
    });
    expect(r.status).toBe(0);
    expect(r.logged).toContain(`node dropped=0 home=/root ${SERVER}`);
  });

  it.skipIf(!hasShell)("starts the server directly when the container does not start as root", () => {
    const r = start({ FAKE_UID: "1000" });
    expect(r.status).toBe(0);
    expect(r.logged).not.toContain("chown");
    expect(r.logged).toContain(`node dropped=0 home=/root ${SERVER}`);
    expect(r.stderr).toBe("");
  });
});

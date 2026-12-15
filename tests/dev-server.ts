import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { getTestDatabaseUrl } from "./test-env";

export type DevServer = { base: string; stop: () => void };

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = typeof address === "object" && address ? address.port : 0;
      probe.close(() => resolve(port));
    });
  });
}

function kill(child: ChildProcess) {
  if (child.pid === undefined) return;
  // next dev starts worker processes of its own: take the whole tree down, and only the tree we started.
  if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"]);
  else child.kill("SIGKILL");
}

/**
 * A real `next dev` server on a free port against the test database, with its own build directory (`distDir`), so that a
 * running `pnpm dev` and other test servers do not collide. `env` is added to the process environment.
 */
export async function startDevServer(distDir: string, env: Record<string, string> = {}): Promise<DevServer> {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const tsconfig = `tsconfig.${distDir.replace(/^\./, "")}.json`;
  writeFileSync(tsconfig, JSON.stringify({ extends: "./tsconfig.json" }));
  const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "-p", String(port)], {
    env: {
      ...process.env,
      DATABASE_URL: getTestDatabaseUrl(),
      APP_URL: base,
      NEXT_DIST_DIR: distDir,
      NEXT_TSCONFIG: tsconfig,
      NEXT_TELEMETRY_DISABLED: "1",
      ...env,
    },
    stdio: "ignore",
  });
  const deadline = Date.now() + 90_000;
  for (;;) {
    try {
      await fetch(`${base}/login`);
      return { base, stop: () => kill(child) };
    } catch {
      if (Date.now() > deadline) {
        kill(child);
        throw new Error("next dev did not start in time");
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
}

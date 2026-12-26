import { mkdir, mkdtemp, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { LocalSdkContext } from "./local-agent-sdk";

// Follow the real npm entry path on every OS. Node can run the offline peer
// without a shell script, a globally installed Pi or a live model account.
export async function piFixture(signal: AbortSignal): Promise<LocalSdkContext> {
  const tmp = await realpath(await mkdtemp(join(tmpdir(), "dw-pr-")));
  const executable = join(
    tmp,
    "lib/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js"
  );
  await mkdir(dirname(executable), { recursive: true });
  const peer = new URL("./local-pi-test-support.ts", import.meta.url);
  await writeFile(executable, "import(" + JSON.stringify(peer.href) + ")");
  const agent = join(tmp, "profile");
  await mkdir(agent);
  return {
    cwd: tmp,
    tmp,
    signal,
    executable,
    version: "1.12.0",
    env: {
      HOME: tmp,
      PI_CODING_AGENT_DIR: agent,
      TRACE: join(tmp, "trace"),
      ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {})
    }
  };
}

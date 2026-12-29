import type { AntigravitySetupState } from "@deepwrite/contracts";
import { writeJsonAtomic } from "@deepwrite/shared/node";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  antigravityToolRoot,
  resolveAntigravityExecutable
} from "./antigravity-executable";
import {
  AntigravityInstaller,
  type AntigravityInstallOptions
} from "./antigravity-install";

vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  return { ...fs, rename: vi.fn(fs.rename) };
});

const version = "1.5.20";
const packageContents = "synthetic executable";
const sha512 = createHash("sha512").update(packageContents).digest("hex");
const bucket =
  "https://storage.googleapis.com/antigravity-public/antigravity-cli/";
const packageUrl = `${bucket}synthetic.exe`;
const manifest = { version, url: packageUrl, sha512 };
const observedAt = "2026-11-29T08:00:00.000Z";
let userDataPath: string;
beforeEach(async () => {
  userDataPath = await mkdtemp(join(tmpdir(), "dw-ag-install-"));
});
afterEach(async () => {
  await rm(userDataPath, { recursive: true, force: true });
});

function fixture(overrides: Partial<AntigravityInstallOptions> = {}) {
  const fetch = vi.fn(async (url: string, _init: RequestInit) =>
    url.endsWith(".json")
      ? Response.json(manifest)
      : new Response(packageContents)
  );
  const probe = vi.fn(async (_path: string) => ({
    version,
    hasAcp: true,
    supportsLogin: true
  }));
  const busy = vi.fn(() => false);
  const states: AntigravitySetupState["install"][] = [];
  const options: AntigravityInstallOptions = {
    userDataPath,
    platform: "win32",
    arch: "x64",
    home: join(userDataPath, "synthetic-home"),
    env: {},
    fetch,
    probe,
    busy,
    changed: () => states.push(installer.state),
    now: () => Date.parse(observedAt),
    ...overrides
  };
  const installer = new AntigravityInstaller(options);
  const root = antigravityToolRoot(userDataPath, options);
  const downloads = join(root, "downloads");
  const extension = options.platform === "win32" ? "exe" : "tar.gz";
  return {
    options,
    installer,
    root,
    fetch,
    probe,
    busy,
    states,
    downloads,
    path: join(downloads, `${version}.${extension}`),
    receipt: join(downloads, `${version}.json`),
    active: join(root, "active.json")
  };
}

it("streams into a .part file and cancels without a package or receipt", async () => {
  const { installer, fetch, path, receipt, states, downloads } = fixture();
  const cancelled = vi.fn();
  fetch.mockResolvedValueOnce(Response.json(manifest)).mockResolvedValueOnce(
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array([1, 2, 3]));
        },
        cancel: cancelled
      })
    )
  );
  const pending = installer.download();
  await vi.waitFor(async () => {
    const part = (await readdir(downloads)).find((file) =>
      file.endsWith(".part")
    );
    expect(part).toBeDefined();
    expect((await stat(join(downloads, part!))).size).toBe(3);
  });
  expect(installer.state.state).toBe("downloading");
  await installer.cancelDownload();
  await pending;
  expect(await readdir(downloads)).toEqual([]);
  await expect(stat(path)).rejects.toMatchObject({ code: "ENOENT" });
  await expect(stat(receipt)).rejects.toMatchObject({ code: "ENOENT" });
  expect(cancelled).toHaveBeenCalledOnce();
  expect(states.at(-1)).toEqual({ state: "idle" });
});

it("throttles byte progress to one update per 200 ms and restores the completed download on restart", async () => {
  const times = [0, 50, 199, 200, 220, 399, 400];
  const { installer, fetch, path, states, options, receipt } = fixture({
    now: () => times.shift() ?? 400
  });
  const body = "abcdef";
  fetch
    .mockResolvedValueOnce(
      Response.json({
        ...manifest,
        sha512: createHash("sha512").update(body).digest("hex")
      })
    )
    .mockResolvedValueOnce(
      new Response(
        new ReadableStream({
          start(controller) {
            for (const byte of new TextEncoder().encode(body))
              controller.enqueue(new Uint8Array([byte]));
            controller.close();
          }
        }),
        { headers: { "content-length": "6" } }
      )
    );
  await installer.download();
  expect(
    states
      .filter((state) => state.state === "downloading")
      .map(({ receivedBytes }) => receivedBytes)
  ).toEqual([0, 3, 6]);
  expect(states.at(-2)).toMatchObject({ totalBytes: 6 });
  expect(await readFile(path, "utf8")).toBe(body);
  expect(JSON.parse(await readFile(receipt, "utf8"))).toMatchObject({
    version,
    file: `${version}.exe`,
    bytes: 6
  });
  const restarted = new AntigravityInstaller(options);
  await restarted.restore();
  expect(restarted.state).toEqual({ state: "downloaded", version });
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("cleans a download whose streamed bytes do not match the manifest", async () => {
  const { installer, fetch, downloads } = fixture();
  fetch
    .mockResolvedValueOnce(Response.json(manifest))
    .mockResolvedValueOnce(new Response("wrong bytes"));
  await installer.download();
  expect(installer.state).toMatchObject({
    state: "failed",
    error: "checksum",
    retry: "download"
  });
  expect(await readdir(downloads)).toEqual([]);
});

it("rechecks the saved package and removes it if it has been changed", async () => {
  const { installer, path, receipt, active, probe, fetch } = fixture();
  await installer.download();
  await writeFile(path, "tampered");
  await expect(installer.install()).resolves.toBe(false);
  expect(installer.state).toMatchObject({
    state: "failed",
    error: "checksum",
    retry: "download"
  });
  for (const file of [path, receipt, active])
    await expect(stat(file)).rejects.toMatchObject({ code: "ENOENT" });
  expect(probe).not.toHaveBeenCalled();
  await installer.download();
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(installer.state).toEqual({ state: "downloaded", version });
});

it("keeps the active directory and package on verification failure and retries without downloading", async () => {
  const { installer, options, fetch, path, active, root, probe } = fixture();
  const oldId = "2".repeat(64);
  const oldDir = join(root, "versions", oldId);
  const name = "antigravity.exe";
  await writeJsonAtomic(join(oldDir, ".install-complete.json"), {
    version: "1.5.17",
    executable: { name, bytes: 3 }
  });
  await writeFile(join(oldDir, name), "old");
  await writeJsonAtomic(active, { releaseId: oldId });
  const before = await readFile(active, "utf8");
  await installer.download();
  probe.mockResolvedValueOnce({
    version: "1.5.99",
    hasAcp: true,
    supportsLogin: true
  });
  await expect(installer.install()).resolves.toBe(false);
  expect(installer.state).toMatchObject({
    state: "failed",
    error: "verify",
    retry: "install"
  });
  expect(await readFile(active, "utf8")).toBe(before);
  expect(await readFile(path, "utf8")).toBe(packageContents);
  const execProbe = vi.fn(async () => ({
    version: "1.5.17",
    hasAcp: true,
    supportsLogin: true
  }));
  await expect(
    resolveAntigravityExecutable(userDataPath, options, execProbe)
  ).resolves.toMatchObject({
    state: "ready",
    source: "managed",
    path: join(oldDir, name),
    version: "1.5.17"
  });
  expect(probe).toHaveBeenCalledExactlyOnceWith(
    expect.stringContaining(name),
    90_000
  );

  await expect(installer.install()).resolves.toBe(true);
  expect(fetch).toHaveBeenCalledTimes(2);
  const newId = sha512.slice(0, 64);
  expect(JSON.parse(await readFile(active, "utf8"))).toEqual({
    releaseId: newId
  });
  expect(
    JSON.parse(
      await readFile(
        join(root, "versions", newId, ".install-complete.json"),
        "utf8"
      )
    )
  ).toEqual({ version, executable: { name, bytes: packageContents.length } });
  expect(await readFile(join(root, "versions", newId, name), "utf8")).toBe(
    packageContents
  );
  expect(await readFile(join(oldDir, name), "utf8")).toBe("old");
});

it("repairs an incomplete release without removing its files or replacing the active binary", async () => {
  const { installer, root, active, options, fetch } = fixture();
  const id = sha512.slice(0, 64);
  const broken = join(root, "versions", id);
  const marker = join(broken, ".install-complete.json");
  await writeJsonAtomic(marker, {
    version,
    executable: { name: "antigravity.exe", bytes: packageContents.length }
  });
  await writeJsonAtomic(active, { releaseId: id });
  await installer.download();
  const restored = new AntigravityInstaller(options);
  await restored.restore();
  expect(restored.state).toMatchObject({ state: "downloaded", version });
  await expect(restored.install()).resolves.toBe(true);
  const { releaseId } = JSON.parse(await readFile(active, "utf8"));
  expect(releaseId).toMatch(/^[a-f0-9]{64}$/u);
  expect(releaseId).not.toBe(id);
  expect(await readdir(broken)).toEqual([".install-complete.json"]);
  const binary = join(root, "versions", releaseId, "antigravity.exe");
  expect(await readFile(binary, "utf8")).toBe(packageContents);
  expect(fetch).toHaveBeenCalledTimes(2);
  await restored.download();
  await expect(restored.install()).resolves.toBe(true);
  expect(JSON.parse(await readFile(active, "utf8"))).toEqual({ releaseId });
  expect(await readdir(join(root, "versions"))).toHaveLength(2);
});

it("retries a transient Windows sharing violation without fetching another package", async () => {
  const { installer, fetch } = fixture();
  await installer.download();
  vi.mocked(rename).mockRejectedValueOnce(
    Object.assign(new Error(), { code: "EPERM" })
  );
  expect(await installer.install()).toBe(true);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it.skipIf(process.platform === "win32")(
  "repairs a Unix binary whose execute bit was removed",
  async () => {
    const { installer, fetch, root, active } = fixture({
      platform: "linux",
      exec: async (_command, args) =>
        writeFile(join(args[3]!, "antigravity"), "binary")
    });
    fetch.mockResolvedValueOnce(
      Response.json({ ...manifest, url: bucket + "test.tar.gz" })
    );
    await installer.download();
    expect(await installer.install()).toBe(true);
    const id = sha512.slice(0, 64);
    const old = join(root, "versions", id, "antigravity");
    await chmod(old, 0o600);
    await installer.download();
    expect(await installer.install()).toBe(true);
    const { releaseId } = JSON.parse(await readFile(active, "utf8"));
    expect(releaseId).not.toBe(id);
    expect((await stat(old)).mode & 0o777).toBe(0o600);
    expect(
      (await stat(join(root, "versions", releaseId, "antigravity"))).mode &
        0o777
    ).toBe(0o755);
  }
);

it("reuses a complete matching release but never activates a corrupted binary of the same size", async () => {
  const { installer, root, active } = fixture();
  const id = sha512.slice(0, 64);
  const binary = join(root, "versions", id, "antigravity.exe");
  for (const pass of [1, 2, 3]) {
    if (pass === 3) await writeFile(binary, "x".repeat(packageContents.length));
    await installer.download();
    await expect(installer.install()).resolves.toBe(true);
    const { releaseId } = JSON.parse(await readFile(active, "utf8"));
    if (pass < 3) expect(releaseId).toBe(id);
    else {
      expect(releaseId).not.toBe(id);
      expect(await readFile(binary, "utf8")).toBe(
        "x".repeat(packageContents.length)
      );
    }
  }
});

it("does not unlink a stale or occupied partial download", async () => {
  const { installer, downloads, path } = fixture();
  await mkdir(downloads, { recursive: true });
  await writeFile(path + ".part", "another download");
  await installer.download();
  expect(installer.state.state).toBe("downloaded");
  expect(await readFile(path + ".part", "utf8")).toBe("another download");
});

it("distinguishes a blocked version path from a network failure and retains the package", async () => {
  const { installer, root, path, active } = fixture();
  await installer.download();
  await writeFile(join(root, "versions"), "unrelated");
  expect(await installer.install()).toBe(false);
  expect(installer.state).toMatchObject({ error: "path", retry: "install" });
  expect(await readFile(path, "utf8")).toBe(packageContents);
  await expect(stat(active)).rejects.toMatchObject({ code: "ENOENT" });
});

it.each([
  ["ENOSPC", "space"],
  ["EACCES", "permission"],
  ["EROFS", "permission"],
  ["EBUSY", "locked"],
  ["ENAMETOOLONG", "path"],
  ["ENOENT", "verify"]
])("classifies %s during archive extraction", async (code, error) => {
  const { installer, fetch } = fixture({
    platform: "linux",
    exec: async () => {
      throw Object.assign(new Error(), { code });
    }
  });
  fetch.mockResolvedValueOnce(
    Response.json({ ...manifest, url: bucket + "test.tar.gz" })
  );
  await installer.download();
  expect(await installer.install()).toBe(false);
  expect(installer.state).toMatchObject({ error, retry: "install" });
});

it("classifies tar's numeric disk-full exit without exposing paths", async () => {
  const { installer, fetch } = fixture({
    platform: "linux",
    exec: async () => {
      throw Object.assign(new Error(), {
        code: 2,
        stderr: "tar: private-path: Cannot write: No space left on device"
      });
    }
  });
  fetch.mockResolvedValueOnce(
    Response.json({ ...manifest, url: bucket + "test.tar.gz" })
  );
  await installer.download();
  expect(await installer.install()).toBe(false);
  expect(installer.state).toEqual({
    state: "failed",
    version,
    error: "space",
    retry: "install"
  });
});

it("does not report a locked response stream as a filesystem error", async () => {
  const { installer, fetch, downloads } = fixture();
  const response = new Response(packageContents);
  const reader = response.body!.getReader();
  fetch
    .mockResolvedValueOnce(Response.json(manifest))
    .mockResolvedValueOnce(response);
  await installer.download();
  reader.releaseLock();
  expect(installer.state).toMatchObject({
    error: "network",
    retry: "download"
  });
  expect(await readdir(downloads)).toEqual([]);
});

it("won't install while an Antigravity run is active", async () => {
  const { installer, busy, path, active, probe } = fixture();
  await installer.download();
  busy.mockReturnValue(true);
  await expect(installer.install()).resolves.toBe(false);
  expect(installer.state).toMatchObject({
    state: "failed",
    error: "busy",
    retry: "install"
  });
  expect(probe).not.toHaveBeenCalled();
  expect(await readFile(path, "utf8")).toBe(packageContents);
  await expect(stat(active)).rejects.toMatchObject({ code: "ENOENT" });
  busy.mockReturnValue(false);
  await expect(installer.install()).resolves.toBe(true);
});

it("checks only on request and distinguishes latest, newer and failed", async () => {
  const { installer, fetch, states, active } = fixture();
  await installer.restore();
  expect(fetch).not.toHaveBeenCalled();
  await installer.checkUpdate(version);
  expect(installer.state).toEqual({
    state: "up_to_date",
    version,
    checkedAt: observedAt
  });
  await installer.checkUpdate("1.5.9");
  expect(installer.state).toEqual({
    state: "update_available",
    version,
    checkedAt: observedAt
  });
  fetch.mockRejectedValueOnce(new Error("synthetic network error"));
  await installer.checkUpdate("1.5.9");
  expect(installer.state).toEqual({
    state: "failed",
    error: "network",
    checkedAt: observedAt
  });
  expect(states.filter(({ state }) => state === "checking")).toHaveLength(3);
  await expect(stat(active)).rejects.toMatchObject({ code: "ENOENT" });
});

it.each([
  { ...manifest, url: "https://downloads.example.test/synthetic.exe" },
  { ...manifest, url: `${bucket}../synthetic.exe` },
  { ...manifest, sha512: "not-a-checksum" },
  { ...manifest, version: "1.5.20-preview" }
])(
  "rejects a malformed or out-of-scope manifest without issuing a package request (%#)",
  async (invalid) => {
    const { installer, fetch } = fixture();
    fetch.mockResolvedValueOnce(Response.json(invalid));
    await installer.download();
    expect(installer.state).toMatchObject({
      state: "failed",
      error: "verify",
      retry: "download"
    });
    expect(fetch).toHaveBeenCalledOnce();
  }
);

it("accepts the loopback manifest and package overrides only in a test profile", async () => {
  const override = "http://127.0.0.1:8901/manifest.json";
  const loopbackPackage = "http://127.0.0.1:8901/synthetic.exe";
  for (const testing of [false, true]) {
    const { installer, fetch } = fixture({
      env: {
        DEEPWRITE_TEST_ENV: testing ? "1" : "0",
        DEEPWRITE_ANTIGRAVITY_MANIFEST_URL: override
      }
    });
    fetch.mockResolvedValueOnce(
      Response.json({ ...manifest, url: loopbackPackage })
    );
    await installer.download();
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(
      testing
        ? [override, loopbackPackage]
        : [expect.stringMatching(/\/manifests\/windows_amd64\.json$/u)]
    );
    expect(installer.state.state).toBe(testing ? "downloaded" : "failed");
  }
});

it("unpacks a nested Unix binary, sets its executable bit and attempts to remove macOS quarantine", async () => {
  const exec = vi.fn(async (command: string, args: string[]) => {
    if (command === "xattr") throw new Error("Attribute not present");
    expect(args.slice(0, 3)).toEqual([
      "-xzf",
      expect.stringMatching(/\.tar\.gz$/u),
      "-C"
    ]);
    const nested = join(args[3]!, "nested");
    await mkdir(nested);
    await writeFile(join(nested, "antigravity"), "binary", { mode: 0o600 });
  });
  const { installer, root, fetch } = fixture({
    platform: "darwin",
    arch: "arm64",
    exec
  });
  fetch.mockResolvedValueOnce(
    Response.json({ ...manifest, url: `${bucket}synthetic.tar.gz` })
  );
  await installer.download();
  await expect(installer.install()).resolves.toBe(true);
  const executable = join(root, "versions", sha512.slice(0, 64), "antigravity");
  expect(await readFile(executable, "utf8")).toBe("binary");
  if (process.platform !== "win32")
    expect((await stat(executable)).mode & 0o777).toBe(0o755);
  expect(exec).toHaveBeenLastCalledWith("xattr", [
    "-d",
    "com.apple.quarantine",
    expect.stringContaining("antigravity")
  ]);
});

it.skipIf(process.platform !== "darwin")(
  "installs a local tarball and removes a real macOS quarantine attribute",
  async () => {
    const exec = promisify(execFile);
    const archive = join(userDataPath, "synthetic.tar.gz");
    const source = join(userDataPath, "archive-source");
    await mkdir(source);
    await writeFile(join(source, "antigravity"), "synthetic macOS binary");
    await exec("tar", ["-czf", archive, "-C", source, "antigravity"]);
    const bytes = await readFile(archive);
    const archiveSha = createHash("sha512").update(bytes).digest("hex");
    const attribute = "com.apple.quarantine";
    const { installer, root, fetch } = fixture({
      platform: "darwin",
      arch: "arm64",
      exec: async (command, args) => {
        if (command === "xattr")
          await exec("xattr", [
            "-w",
            attribute,
            "0081;00000000;DeepWriteTest;",
            args[2]!
          ]);
        return exec(command, args);
      }
    });
    fetch
      .mockResolvedValueOnce(
        Response.json({
          ...manifest,
          url: `${bucket}synthetic.tar.gz`,
          sha512: archiveSha
        })
      )
      .mockResolvedValueOnce(new Response(new Uint8Array(bytes)));
    await installer.download();
    await expect(installer.install()).resolves.toBe(true);
    const installed = join(
      root,
      "versions",
      archiveSha.slice(0, 64),
      "antigravity"
    );
    expect(await readFile(installed, "utf8")).toBe("synthetic macOS binary");
    await expect(
      exec("xattr", ["-p", attribute, installed])
    ).rejects.toMatchObject({ code: 1 });
  }
);

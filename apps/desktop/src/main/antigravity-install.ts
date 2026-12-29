import {
  AntigravityVersionSchema,
  type AntigravitySetupState
} from "@deepwrite/contracts";
import { isRecord } from "@deepwrite/shared";
import {
  isNodeError,
  readJsonIfExists,
  sha256Hex,
  writeJsonAtomic
} from "@deepwrite/shared/node";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import {
  access,
  chmod,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  rename,
  rm
} from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import {
  activeAntigravityRelease,
  antigravityExecutableName,
  antigravityTestOverrides,
  antigravityToolRoot,
  compareAntigravityVersions,
  installedAntigravityPath,
  probeAntigravityExecutable,
  type AntigravityHostOptions,
  type AntigravityProbe
} from "./antigravity-executable";

const manifestRoot =
  "https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/";
const packagePrefix =
  "https://storage.googleapis.com/antigravity-public/antigravity-cli/";
type Release = { version: string; url: string; sha512: string };
type Download = Release & { file: string; bytes: number };
function parseRelease(raw: unknown): Release | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.url !== "string" ||
    typeof raw.sha512 !== "string" ||
    !/^[a-f0-9]{128}$/iu.test(raw.sha512)
  )
    return undefined;
  const version = AntigravityVersionSchema.safeParse(raw.version).data;
  if (version)
    return { version, url: raw.url, sha512: raw.sha512.toLowerCase() };
  return undefined;
}
type InstallState = AntigravitySetupState["install"];
type InstallError = NonNullable<InstallState["error"]>;
const exec = promisify(execFile);

export type AntigravityInstallOptions = AntigravityHostOptions & {
  userDataPath: string;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  changed: () => void;
  busy: () => boolean;
  probe?: AntigravityProbe;
  resolveProxy?: () => Promise<string | undefined>;
  useSystemProxy?: () => boolean;
  exec?: (path: string, args: string[]) => Promise<unknown>;
  now?: () => number;
};

class InstallFailure extends Error {
  constructor(readonly reason: InstallError) {
    super(reason);
  }
}

function installError(
  error: unknown,
  fallback: InstallError = "other"
): InstallError {
  if (error instanceof InstallFailure) return error.reason;
  if (isNodeError(error, "ENOSPC", "EDQUOT")) return "space";
  if (isNodeError(error, "EBUSY", "ETXTBSY")) return "locked";
  if (isNodeError(error, "EACCES", "EPERM", "EROFS")) return "permission";
  if (
    isNodeError(
      error,
      "EEXIST",
      "ENOTEMPTY",
      "ENOTDIR",
      "EISDIR",
      "ENAMETOOLONG",
      "ELOOP"
    )
  )
    return "path";
  if (isNodeError(error, "EIO", "EFBIG", "EXDEV", "EMFILE", "ENFILE"))
    return "disk";
  // tar reports extraction failures via stderr and a numeric exit status.
  if (isRecord(error) && typeof error.stderr === "string") {
    if (/no space left on device|disk quota exceeded/iu.test(error.stderr))
      return "space";
    if (/permission denied|read-only file system/iu.test(error.stderr))
      return "permission";
  }
  return fallback;
}

// Windows may briefly hold the executable or its directory after the probe exits.
async function publishFile(
  operation: () => Promise<void>,
  platform: NodeJS.Platform
) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await operation();
    } catch (error) {
      const transient =
        isNodeError(error, "EBUSY", "ETXTBSY") ||
        (platform === "win32" && isNodeError(error, "EPERM", "EACCES"));
      if (!transient || attempt >= 4) throw error;
      await delay(50 * 2 ** attempt);
    }
  }
}

async function sha512(path: string) {
  const hash = createHash("sha512");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

async function findExecutable(
  directory: string,
  name: string
): Promise<string | undefined> {
  const entries = await readdir(directory, { withFileTypes: true });
  if (entries.some((entry) => entry.isFile() && entry.name === name))
    return join(directory, name);
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const match = await findExecutable(join(directory, entry.name), name);
    if (match) return match;
  }
  return undefined;
}

export class AntigravityInstaller {
  private readonly platform: NodeJS.Platform;
  private readonly manifestUrl: string | undefined;
  private readonly manifestOverride: string | undefined;
  private readonly root: string;
  private readonly downloads: string;
  private readonly extension: "exe" | "tar.gz";
  private readonly now: () => number;
  private readonly probe: AntigravityProbe;
  private readonly exec: NonNullable<AntigravityInstallOptions["exec"]>;
  private restored: Promise<void> | undefined;
  private release: Release | undefined;
  private checkController: AbortController | undefined;
  private downloaded: Download | undefined;
  private downloadJob:
    { controller: AbortController; done: Promise<void> } | undefined;
  state: InstallState = { state: "idle" };

  constructor(private readonly options: AntigravityInstallOptions) {
    const {
      platform = process.platform,
      arch = process.arch,
      env = process.env
    } = options;
    this.platform = platform;
    this.root = antigravityToolRoot(options.userDataPath, options);
    this.downloads = join(this.root, "downloads");
    this.extension = platform === "win32" ? "exe" : "tar.gz";
    this.now = options.now ?? Date.now;
    this.probe =
      options.probe ??
      probeAntigravityExecutable(env, {
        platform,
        resolveProxy: options.resolveProxy,
        useSystemProxy: options.useSystemProxy
      });
    this.exec =
      options.exec ??
      ((path, args) =>
        exec(path, args, { timeout: 90_000, windowsHide: true }));
    const os =
      platform === "win32"
        ? "windows"
        : platform === "darwin" || platform === "linux"
          ? platform
          : undefined;
    const cpu = arch === "x64" ? "amd64" : arch === "arm64" ? arch : undefined;
    if (os && cpu) {
      this.manifestOverride = antigravityTestOverrides(options)
        ? env.DEEPWRITE_ANTIGRAVITY_MANIFEST_URL || undefined
        : undefined;
      this.manifestUrl =
        this.manifestOverride ?? `${manifestRoot}${os}_${cpu}.json`;
    }
  }

  get platformSupported() {
    return this.manifestUrl !== undefined;
  }
  get inProgress() {
    return (
      this.state.state === "checking" ||
      this.state.state === "downloading" ||
      this.state.state === "installing"
    );
  }

  private update(state: InstallState) {
    this.state = state;
    this.options.changed();
  }

  private packageName(release: Release) {
    return `${release.version}.${this.extension}`;
  }
  private receipt(release: Release) {
    return join(this.downloads, `${release.version}.json`);
  }

  private validPackageUrl(value: string) {
    try {
      const url = new URL(value);
      if (
        url.username ||
        url.password ||
        url.hash ||
        !url.pathname.endsWith(`.${this.extension}`)
      )
        return false;
      if (value.startsWith(packagePrefix) && url.href.startsWith(packagePrefix))
        return true;
      return (
        Boolean(this.manifestOverride) &&
        url.protocol === "http:" &&
        url.hostname === "127.0.0.1" &&
        /^http:\/\/127\.0\.0\.1:\d+\//u.test(value)
      );
    } catch {
      return false;
    }
  }

  restore(): Promise<void> {
    this.restored ??= this.restoreDownloads();
    return this.restored;
  }

  private async restoreDownloads() {
    if (!this.platformSupported) return;
    const active = await activeAntigravityRelease(this.root);
    const entries = await readdir(this.downloads).catch(() => []);
    const candidates: Download[] = [];
    for (const entry of entries) {
      if (!/^\d+\.\d+\.\d+\.json$/u.test(entry)) continue;
      const raw = await readJsonIfExists(join(this.downloads, entry)).catch(
        () => undefined
      );
      const release = parseRelease(raw);
      if (
        !release ||
        !isRecord(raw) ||
        entry !== `${release.version}.json` ||
        (release.sha512.slice(0, 64) === active &&
          (await installedAntigravityPath(this.root, active, this.platform))) ||
        !this.validPackageUrl(release.url)
      )
        continue;
      const { file, bytes } = raw;
      if (
        file !== this.packageName(release) ||
        typeof bytes !== "number" ||
        !Number.isSafeInteger(bytes) ||
        bytes <= 0
      )
        continue;
      if (
        (
          await lstat(join(this.downloads, file)).catch(() => undefined)
        )?.isFile()
      )
        candidates.push({ ...release, file, bytes });
    }
    candidates.sort((a, b) => compareAntigravityVersions(b.version, a.version));
    this.downloaded = candidates[0];
    if (this.downloaded)
      this.state = { state: "downloaded", version: this.downloaded.version };
  }

  private async fetchManifest(signal?: AbortSignal): Promise<Release> {
    if (!this.manifestUrl) throw new InstallFailure("unsupported");
    const deadline = AbortSignal.timeout(30_000);
    try {
      const response = await this.options.fetch(this.manifestUrl, {
        signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
        redirect: "error"
      });
      if (!response.ok) throw new InstallFailure("network");
      const raw: unknown = await response.json();
      const data = parseRelease(raw);
      if (!data || !this.validPackageUrl(data.url))
        throw new InstallFailure("verify");
      return data;
    } catch (err) {
      if (err instanceof InstallFailure) throw err;
      throw new InstallFailure(
        err instanceof SyntaxError ? "verify" : "network"
      );
    }
  }

  async checkUpdate(currentVersion: string | undefined) {
    await this.restore();
    if (this.inProgress) return;
    const controller = new AbortController();
    this.checkController = controller;
    this.update({ state: "checking" });
    try {
      const release = await this.fetchManifest(controller.signal);
      if (controller.signal.aborted) return;
      this.release = release;
      this.update({
        state:
          currentVersion &&
          compareAntigravityVersions(release.version, currentVersion) <= 0
            ? "up_to_date"
            : "update_available",
        version: release.version,
        checkedAt: new Date(this.now()).toISOString()
      });
    } catch (error) {
      if (controller.signal.aborted) return;
      this.release = undefined;
      this.update({
        state: "failed",
        error: error instanceof InstallFailure ? error.reason : "other",
        checkedAt: new Date(this.now()).toISOString()
      });
    } finally {
      if (this.checkController === controller) this.checkController = undefined;
    }
  }

  async useLocal() {
    this.checkController?.abort();
    await this.cancelDownload();
    this.release = undefined;
    this.update({ state: "idle" });
  }

  async download() {
    await this.restore();
    if (this.inProgress) return;
    const previous = this.state;
    const controller = new AbortController();
    this.update({
      state: "downloading",
      receivedBytes: 0,
      ...(this.release ? { version: this.release.version } : {})
    });
    const done = this.downloadPackage(controller.signal, previous).finally(
      () => {
        this.downloadJob = undefined;
      }
    );
    this.downloadJob = { controller, done };
    await done;
  }

  async cancelDownload() {
    this.downloadJob?.controller.abort();
    await this.downloadJob?.done;
  }

  private async downloadPackage(signal: AbortSignal, previous: InstallState) {
    let release: Release | undefined;
    let part: string | undefined;
    let unpublished: string | undefined;
    let next: InstallState;
    try {
      release = this.release ?? (await this.fetchManifest(signal));
      this.release = release;
      signal.throwIfAborted();
      if (
        this.downloaded?.sha512 !== release.sha512 ||
        this.downloaded.version !== release.version
      ) {
        const file = this.packageName(release);
        const packagePath = join(this.downloads, file);
        const partialPath = join(this.downloads, randomUUID() + ".part");
        part = partialPath;
        await mkdir(this.downloads, { recursive: true, mode: 0o700 });
        const bytes = await this.streamPackage(release, part, signal);
        signal.throwIfAborted();
        await publishFile(
          () => rename(partialPath, packagePath),
          this.platform
        );
        unpublished = packagePath;
        const downloaded = { ...release, file, bytes };
        await publishFile(
          () => writeJsonAtomic(this.receipt(downloaded), downloaded),
          this.platform
        );
        this.downloaded = downloaded;
        unpublished = undefined;
      }
      next = { state: "downloaded", version: release.version };
    } catch (error) {
      next = signal.aborted
        ? this.downloaded
          ? { state: "downloaded", version: this.downloaded.version }
          : previous
        : {
            state: "failed",
            ...(release ? { version: release.version } : {}),
            error: installError(error),
            retry: "download"
          };
    } finally {
      if (part) await rm(part, { force: true }).catch(() => undefined);
      if (unpublished) {
        await rm(unpublished, { force: true }).catch(() => undefined);
        if (this.downloaded?.version === release?.version)
          this.downloaded = undefined;
      }
    }
    this.update(next);
  }

  private async streamPackage(
    release: Release,
    path: string,
    signal: AbortSignal
  ) {
    const response = await this.options
      .fetch(release.url, { signal, redirect: "error" })
      .catch(() => {
        throw new InstallFailure("network");
      });
    if (!response.ok || !response.body || response.body.locked)
      throw new InstallFailure("network");
    const length = Number(response.headers.get("content-length"));
    const total =
      Number.isSafeInteger(length) && length > 0 ? { totalBytes: length } : {};
    const received = (bytes: number) =>
      this.update({
        state: "downloading",
        version: release.version,
        receivedBytes: bytes,
        ...total
      });
    const reader = response.body.getReader();
    const cancel = () => {
      void reader.cancel().catch(() => undefined);
    };
    signal.addEventListener("abort", cancel, { once: true });
    if (signal.aborted) cancel();
    let lastProgress = this.now();
    let bytes = 0;
    const hash = createHash("sha512");
    let file;
    try {
      file = await open(path, "wx", 0o600);
      for (;;) {
        signal.throwIfAborted();
        const { value, done } = await reader.read().catch(() => {
          throw new InstallFailure("network");
        });
        if (done) break;
        await file.writeFile(value);
        hash.update(value);
        bytes += value.byteLength;
        const now = this.now();
        if (now - lastProgress >= 200) {
          lastProgress = now;
          received(bytes);
        }
      }
    } finally {
      signal.removeEventListener("abort", cancel);
      cancel();
      await file?.close();
    }
    signal.throwIfAborted();
    if (bytes === 0 || hash.digest("hex") !== release.sha512)
      throw new InstallFailure("checksum");
    return bytes;
  }

  async install(): Promise<boolean> {
    await this.restore();
    if (this.inProgress) return false;
    const downloaded = this.downloaded;
    if (!downloaded) return false;
    const { version } = downloaded;
    if (this.options.busy()) {
      this.update({
        state: "failed",
        version,
        error: "busy",
        retry: "install"
      });
      return false;
    }
    this.update({ state: "installing", version });
    const packagePath = join(this.downloads, downloaded.file);
    let work: string | undefined;
    try {
      const digest = await sha512(packagePath).catch((error: unknown) => {
        if (isNodeError(error, "ENOENT")) return undefined;
        throw error;
      });
      if (digest !== downloaded.sha512) {
        this.downloaded = undefined;
        await this.removeDownload(downloaded);
        throw new InstallFailure("checksum");
      }
      const versions = join(this.root, "versions");
      await mkdir(versions, { recursive: true, mode: 0o700 });
      work = await mkdtemp(join(versions, ".install-"));
      const staging = join(work, "release");
      await mkdir(staging, { mode: 0o700 });
      const name = antigravityExecutableName(this.platform);
      const executable = join(staging, name);
      await this.unpack(packagePath, work, executable, name);
      const result = await this.probe(executable, 90_000).catch(
        () => undefined
      );
      if (
        !result?.hasAcp ||
        !result.supportsLogin ||
        result.version !== version
      )
        throw new InstallFailure("verify");
      const { size: bytes } = await lstat(executable);
      await publishFile(
        () =>
          writeJsonAtomic(join(staging, ".install-complete.json"), {
            version,
            executable: { name, bytes }
          }),
        this.platform
      );
      const releaseId = await this.publishRelease(
        downloaded,
        staging,
        executable
      );
      await publishFile(
        () => writeJsonAtomic(join(this.root, "active.json"), { releaseId }),
        this.platform
      );
      this.downloaded = undefined;
      await this.removeDownload(downloaded);
      this.update({ state: "idle" });
      return true;
    } catch (error) {
      const reason = installError(error);
      this.update({
        state: "failed",
        version,
        error: reason,
        retry: this.downloaded ? "install" : "download"
      });
      return false;
    } finally {
      if (work)
        await rm(work, { force: true, recursive: true }).catch(() => undefined);
    }
  }

  private async publishRelease(
    download: Download,
    staging: string,
    executable: string
  ) {
    const versions = join(this.root, "versions");
    // A damaged release may still be in use. Each repair uses a stable sibling
    // so retrying a failed active.json write can reuse the verified copy.
    for (let id = download.sha512.slice(0, 64); ; id = sha256Hex(id)) {
      const target = join(versions, id);
      const existing = await lstat(target).catch((error: unknown) => {
        if (!isNodeError(error, "ENOENT")) throw error;
      });
      if (!existing) {
        await publishFile(() => rename(staging, target), this.platform);
        return id;
      }
      if (!existing.isDirectory()) throw new InstallFailure("path");
      const binary = await installedAntigravityPath(
        this.root,
        id,
        this.platform
      );
      if (!binary) continue;
      if (
        this.platform !== "win32" &&
        !(await access(binary, constants.X_OK).then(
          () => true,
          () => false
        ))
      )
        continue;
      if ((await sha512(binary)) === (await sha512(executable))) return id;
    }
  }

  private async removeDownload(download: Download) {
    await Promise.all([
      rm(join(this.downloads, download.file), { force: true }).catch(
        () => undefined
      ),
      rm(this.receipt(download), { force: true }).catch(() => undefined)
    ]);
  }

  private async unpack(
    packagePath: string,
    work: string,
    executable: string,
    name: string
  ) {
    if (this.platform === "win32") {
      await copyFile(packagePath, executable);
      return;
    }
    const unpacked = join(work, "unpacked");
    await mkdir(unpacked);
    await this.exec("tar", ["-xzf", packagePath, "-C", unpacked]).catch(
      (error: unknown) => {
        throw new InstallFailure(installError(error, "verify"));
      }
    );
    const binary = await findExecutable(unpacked, name);
    if (!binary) throw new InstallFailure("verify");
    await copyFile(binary, executable);
    await chmod(executable, 0o755);
    if (this.platform === "darwin")
      await this.exec("xattr", [
        "-d",
        "com.apple.quarantine",
        executable
      ]).catch(() => undefined);
  }
}

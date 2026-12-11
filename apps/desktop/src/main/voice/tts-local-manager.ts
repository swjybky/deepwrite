import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, readdir, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { VoiceTtsLocalStatus } from "@deepwrite/contracts";
import { electronRemoteFetch } from "../electron-remote-fetch";
import { extractPcm16FromWavOrRaw } from "./tts-provider";
import type { VoiceFetcher } from "./voice-provider";

export const SHERPA_RUNTIME_VERSION = "2.0.3";
export const KOKORO_MODEL_ID = "kokoro-int8-multi-lang-v1_1";

const RUNTIME_ARCHIVES: Record<string, string> = {
  "linux/x64": "sherpa-onnx-v2.0.3-linux-x64-shared.tar.bz2",
  "linux/arm64": "sherpa-onnx-v2.0.3-linux-aarch64-shared-cpu.tar.bz2",
  "darwin/arm64": "sherpa-onnx-v2.0.3-osx-universal2-shared.tar.bz2",
  "darwin/x64": "sherpa-onnx-v2.0.3-osx-universal2-shared.tar.bz2",
  "win32/x64": "sherpa-onnx-v2.0.3-win-x64-shared-MT-Release.tar.bz2"
};
const RUNTIME_BASE_URL =
  "https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.3";
const MODEL_URL =
  "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-int8-multi-lang-v1_1.tar.bz2";
export interface TtsLocalManagerOptions {
  platform?: NodeJS.Platform;
  arch?: string;
  fetcher?: VoiceFetcher;
  now?: () => number;
}

export interface TtsLocalSynthesizeOptions {
  text: string;
  voice: string;
  customDir?: string;
  signal: AbortSignal;
}

export interface TtsLocalInstallOptions {
  mirrorBaseUrl?: string;
  customDir?: string;
}

export interface TtsLocalManagerApi {
  getStatus(customDir?: string): Promise<VoiceTtsLocalStatus>;
  install(
    options: TtsLocalInstallOptions,
    onStatus: (status: VoiceTtsLocalStatus) => void
  ): Promise<VoiceTtsLocalStatus>;
  cancelInstall(): Promise<VoiceTtsLocalStatus>;
  uninstall(customDir?: string): Promise<VoiceTtsLocalStatus>;
  synthesizeSegment(
    options: TtsLocalSynthesizeOptions
  ): Promise<{ pcm: Buffer; sampleRate: number }>;
}

interface Layout {
  root: string;
  runtimeDir: string;
  modelsDir: string;
  executable?: string;
  model?: string;
  voices?: string;
  tokens?: string;
  dataDir?: string;
  lexicons: string[];
  dictDir?: string;
}

class LocalInstallError extends Error {}

async function findEntry(
  root: string,
  name: string,
  kind: "file" | "directory",
  depth = 4
): Promise<string | undefined> {
  if (depth < 0) return undefined;
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch {
    return undefined;
  }
  for (const entry of entries) {
    if (entry.name !== name) continue;
    const path = join(root, entry.name);
    try {
      const info = await stat(path);
      if (kind === "file" ? info.isFile() : info.isDirectory()) return path;
    } catch {
      // Ignore races while the installer is extracting archives.
    }
  }
  for (const entry of entries) {
    let isDirectory = entry.isDirectory();
    if (!isDirectory && entry.isSymbolicLink()) {
      isDirectory = await stat(join(root, entry.name)).then(
        (info) => info.isDirectory(),
        () => false
      );
    }
    if (!isDirectory) continue;
    const found = await findEntry(
      join(root, entry.name),
      name,
      kind,
      depth - 1
    );
    if (found) return found;
  }
  return undefined;
}

function runFile(
  file: string,
  args: string[],
  options: {
    env?: NodeJS.ProcessEnv;
    signal?: AbortSignal;
    timeoutMs?: number;
  }
): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      {
        ...(options.env ? { env: options.env } : {}),
        ...(options.signal ? { signal: options.signal } : {}),
        timeout: options.timeoutMs ?? 120_000,
        windowsHide: true
      },
      (error) => {
        if (error) reject(error);
        else resolve();
      }
    );
  });
}

function errorCode(error: unknown): string | undefined {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return typeof code === "string" ? code : undefined;
}

function clampedSid(voice: string): number {
  const tail = (voice.split(":").at(-1) ?? "").trim();
  if (!/^\d+$/u.test(tail)) return 3;
  const value = Number.parseInt(tail, 10);
  if (!Number.isSafeInteger(value)) return 3;
  return Math.min(102, Math.max(0, value));
}

export class VoiceTtsLocalManager implements TtsLocalManagerApi {
  private readonly platform: NodeJS.Platform;
  private readonly arch: string;
  private readonly fetcher: VoiceFetcher;
  private readonly now: () => number;
  private installController: AbortController | undefined;
  private installPromise: Promise<VoiceTtsLocalStatus> | undefined;
  private installCustomDir: string | undefined;
  private activeProgress: VoiceTtsLocalStatus["progress"] | undefined =
    undefined;
  private lastError: string | undefined;
  private lastEmitAt = 0;

  constructor(
    private readonly userDataPath: string,
    options: TtsLocalManagerOptions = {}
  ) {
    this.platform = options.platform ?? process.platform;
    this.arch = options.arch ?? process.arch;
    this.fetcher = options.fetcher ?? electronRemoteFetch;
    this.now = options.now ?? Date.now;
  }

  get platformSupported(): boolean {
    return Boolean(RUNTIME_ARCHIVES[`${this.platform}/${this.arch}`]);
  }

  private installRoot(customDir?: string): string {
    const trimmed = customDir?.trim();
    return trimmed ? trimmed : join(this.userDataPath, "tts-local");
  }

  private runtimeArchiveName(): string | undefined {
    return RUNTIME_ARCHIVES[`${this.platform}/${this.arch}`];
  }

  private async resolveLayout(customDir?: string): Promise<Layout> {
    const root = this.installRoot(customDir);
    const runtimeDir = join(root, "runtime");
    const modelsDir = join(root, "models");
    const executableName =
      this.platform === "win32"
        ? "sherpa-onnx-offline-tts.exe"
        : "sherpa-onnx-offline-tts";
    const executable = await findEntry(runtimeDir, executableName, "file");
    const model =
      (await findEntry(modelsDir, "model.int8.onnx", "file")) ??
      (await findEntry(modelsDir, "model.onnx", "file"));
    const voices = await findEntry(modelsDir, "voices.bin", "file");
    const tokens = await findEntry(modelsDir, "tokens.txt", "file");
    const dataDir = await findEntry(modelsDir, "espeak-ng-data", "directory");
    const lexicons = (
      await Promise.all(
        ["lexicon-us-en.txt", "lexicon-zh.txt"].map((name) =>
          findEntry(modelsDir, name, "file")
        )
      )
    ).filter((entry): entry is string => Boolean(entry));
    const dictDir = await findEntry(modelsDir, "dict", "directory");
    return {
      root,
      runtimeDir,
      modelsDir,
      ...(executable ? { executable } : {}),
      ...(model ? { model } : {}),
      ...(voices ? { voices } : {}),
      ...(tokens ? { tokens } : {}),
      ...(dataDir ? { dataDir } : {}),
      lexicons,
      ...(dictDir ? { dictDir } : {})
    };
  }

  private modelInstalled(layout: Layout): boolean {
    return Boolean(
      layout.model && layout.voices && layout.tokens && layout.dataDir
    );
  }

  private statusFrom(
    layout: Layout,
    state: VoiceTtsLocalStatus["state"],
    extra: {
      progress?: VoiceTtsLocalStatus["progress"] | undefined;
      errorMessage?: string | undefined;
    }
  ): VoiceTtsLocalStatus {
    return {
      state,
      platformSupported: this.platformSupported,
      runtimeInstalled: Boolean(layout.executable),
      modelInstalled: this.modelInstalled(layout),
      installDir: layout.root,
      runtimeVersion: SHERPA_RUNTIME_VERSION,
      modelId: KOKORO_MODEL_ID,
      ...(extra.progress ? { progress: extra.progress } : {}),
      ...(extra.errorMessage ? { errorMessage: extra.errorMessage } : {})
    };
  }

  async getStatus(customDir?: string): Promise<VoiceTtsLocalStatus> {
    const layout = await this.resolveLayout(customDir);
    if (this.installPromise) {
      return this.statusFrom(layout, "installing", {
        progress: this.activeProgress
      });
    }
    if (!this.platformSupported) {
      return this.statusFrom(layout, "error", {
        errorMessage: "当前系统暂不支持本地朗读组件。"
      });
    }
    const runtimeInstalled = Boolean(layout.executable);
    const modelInstalled = this.modelInstalled(layout);
    if (runtimeInstalled && modelInstalled) {
      return this.statusFrom(layout, "installed", {});
    }
    if (this.lastError) {
      return this.statusFrom(layout, "error", {
        errorMessage: this.lastError
      });
    }
    return this.statusFrom(layout, "not-installed", {});
  }

  private progress(
    phase: NonNullable<VoiceTtsLocalStatus["progress"]>["phase"],
    percent: number,
    downloadedBytes = 0,
    totalBytes = 0
  ): VoiceTtsLocalStatus["progress"] {
    return {
      phase,
      percent: Math.min(100, Math.max(0, percent)),
      downloadedBytes,
      totalBytes
    };
  }

  private publish(
    layout: Layout,
    state: VoiceTtsLocalStatus["state"],
    progress: VoiceTtsLocalStatus["progress"],
    onStatus: (status: VoiceTtsLocalStatus) => void,
    force: boolean,
    errorMessage?: string
  ): void {
    this.activeProgress = progress;
    const now = this.now();
    if (!force && now - this.lastEmitAt < 150) return;
    this.lastEmitAt = now;
    onStatus(
      this.statusFrom(layout, state, {
        progress,
        errorMessage
      })
    );
  }

  private mirrorUrl(mirror: string | undefined, original: string): string {
    const value = mirror?.trim();
    if (!value) return original;
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw new LocalInstallError("镜像地址无效，请填写 HTTPS 地址。");
    }
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw new LocalInstallError("镜像地址无效，请填写 HTTPS 地址。");
    return `${value.replace(/\/+$/u, "")}/${original}`;
  }

  private async download(
    url: string,
    destination: string,
    signal: AbortSignal,
    phase: "downloading-runtime" | "downloading-model",
    startPercent: number,
    endPercent: number,
    publish: (progress: VoiceTtsLocalStatus["progress"]) => void
  ): Promise<void> {
    let response: Response;
    try {
      response = await this.fetcher(url, { signal, redirect: "error" });
    } catch (error) {
      if (signal.aborted) throw error;
      throw new LocalInstallError(
        "下载本地朗读组件失败，请检查网络或镜像设置后重试。"
      );
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel().catch(() => undefined);
      throw new LocalInstallError(
        `下载本地朗读组件失败（HTTP ${response.status}），请稍后重试。`
      );
    }
    const length = Number(response.headers.get("content-length"));
    const totalBytes = Number.isSafeInteger(length) && length > 0 ? length : 0;
    await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
    const file = await open(destination, "wx", 0o600);
    const reader = response.body.getReader();
    const cancel = () => {
      void reader.cancel().catch(() => undefined);
    };
    signal.addEventListener("abort", cancel, { once: true });
    let downloadedBytes = 0;
    try {
      while (true) {
        if (signal.aborted) throw new LocalInstallError("安装已取消。");
        const { value, done } = await reader.read();
        if (done) break;
        await file.writeFile(value);
        downloadedBytes += value.byteLength;
        const ratio = totalBytes > 0 ? downloadedBytes / totalBytes : 0;
        publish(
          this.progress(
            phase,
            startPercent + (endPercent - startPercent) * Math.min(1, ratio),
            downloadedBytes,
            totalBytes
          )
        );
      }
    } finally {
      signal.removeEventListener("abort", cancel);
      cancel();
      await file.close();
    }
    if (downloadedBytes === 0)
      throw new LocalInstallError("下载的本地朗读组件为空，请重试。");
  }

  async install(
    options: TtsLocalInstallOptions,
    onStatus: (status: VoiceTtsLocalStatus) => void
  ): Promise<VoiceTtsLocalStatus> {
    if (this.installPromise) return this.installPromise;
    const customDir = options.customDir;
    const controller = new AbortController();
    this.installController = controller;
    this.installCustomDir = customDir;
    this.lastError = undefined;
    this.activeProgress = this.progress("downloading-runtime", 0);
    const layout = await this.resolveLayout(customDir);
    const promise = this.runInstall(
      options,
      layout,
      controller,
      onStatus
    ).finally(() => {
      if (this.installPromise === promise) {
        this.installPromise = undefined;
        this.installController = undefined;
        this.installCustomDir = undefined;
        this.activeProgress = undefined;
      }
    });
    this.installPromise = promise;
    return promise;
  }

  private async runInstall(
    options: TtsLocalInstallOptions,
    layout: Layout,
    controller: AbortController,
    onStatus: (status: VoiceTtsLocalStatus) => void
  ): Promise<VoiceTtsLocalStatus> {
    const { signal } = controller;
    const runtimeArchive = this.runtimeArchiveName();
    const temporaryDir = join(layout.root, ".tmp");
    const created: string[] = [];
    const cleanup = async () => {
      await Promise.all(
        created.map((path) => rm(path, { force: true }).catch(() => undefined))
      );
      await rm(temporaryDir, { recursive: true, force: true }).catch(
        () => undefined
      );
    };
    try {
      if (!runtimeArchive || !this.platformSupported)
        throw new LocalInstallError("当前系统暂不支持本地朗读组件。");
      await mkdir(layout.root, { recursive: true, mode: 0o700 });
      await mkdir(temporaryDir, { recursive: true, mode: 0o700 });
      if (!layout.executable) {
        const archivePath = join(
          temporaryDir,
          `runtime-${randomUUID()}.tar.bz2`
        );
        created.push(archivePath);
        await this.download(
          this.mirrorUrl(
            options.mirrorBaseUrl,
            `${RUNTIME_BASE_URL}/${runtimeArchive}`
          ),
          archivePath,
          signal,
          "downloading-runtime",
          0,
          45,
          (progress) =>
            this.publish(layout, "installing", progress, onStatus, false)
        );
        this.publish(
          layout,
          "installing",
          this.progress("extracting-runtime", 48),
          onStatus,
          true
        );
        await mkdir(layout.runtimeDir, { recursive: true, mode: 0o700 });
        await runFile("tar", ["-xjf", archivePath, "-C", layout.runtimeDir], {
          signal
        }).catch((error: unknown) => {
          if (signal.aborted) throw error;
          throw new LocalInstallError(
            "解压本地朗读运行时失败，请检查磁盘空间后重试。"
          );
        });
      }
      if (!this.modelInstalled(layout)) {
        const archivePath = join(temporaryDir, `model-${randomUUID()}.tar.bz2`);
        created.push(archivePath);
        await this.download(
          this.mirrorUrl(options.mirrorBaseUrl, MODEL_URL),
          archivePath,
          signal,
          "downloading-model",
          50,
          95,
          (progress) =>
            this.publish(layout, "installing", progress, onStatus, false)
        );
        this.publish(
          layout,
          "installing",
          this.progress("extracting-model", 97),
          onStatus,
          true
        );
        await mkdir(layout.modelsDir, { recursive: true, mode: 0o700 });
        await runFile("tar", ["-xjf", archivePath, "-C", layout.modelsDir], {
          signal
        }).catch((error: unknown) => {
          if (signal.aborted) throw error;
          throw new LocalInstallError(
            "解压本地朗读模型失败，请检查磁盘空间后重试。"
          );
        });
      }
      this.publish(
        layout,
        "installing",
        this.progress("verifying", 99),
        onStatus,
        true
      );
      const verified = await this.resolveLayout(this.installCustomDir);
      if (!verified.executable || !this.modelInstalled(verified))
        throw new LocalInstallError("本地朗读组件校验失败，请重新安装。");
      this.lastError = undefined;
      const status = this.statusFrom(verified, "installed", {
        progress: this.progress("verifying", 100)
      });
      onStatus(status);
      return status;
    } catch (error) {
      if (signal.aborted) {
        this.activeProgress = undefined;
        const current = await this.resolveLayout(this.installCustomDir);
        const installed =
          Boolean(current.executable) && this.modelInstalled(current);
        return this.statusFrom(
          current,
          installed ? "installed" : "not-installed",
          {}
        );
      }
      this.lastError =
        error instanceof LocalInstallError
          ? error.message
          : "本地朗读组件安装失败，请检查网络和磁盘空间后重试。";
      this.activeProgress = undefined;
      const status = this.statusFrom(layout, "error", {
        errorMessage: this.lastError
      });
      onStatus(status);
      return status;
    } finally {
      await cleanup();
    }
  }

  async cancelInstall(): Promise<VoiceTtsLocalStatus> {
    const customDir = this.installCustomDir;
    this.installController?.abort();
    await this.installPromise?.catch(() => undefined);
    return this.getStatus(customDir);
  }

  async uninstall(customDir?: string): Promise<VoiceTtsLocalStatus> {
    this.installController?.abort();
    await this.installPromise?.catch(() => undefined);
    const root = this.installRoot(customDir).trim();
    if (
      !root ||
      root === "/" ||
      root === this.userDataPath ||
      root === homedir()
    )
      return this.getStatus(customDir);
    await rm(root, { recursive: true, force: true });
    this.lastError = undefined;
    this.activeProgress = undefined;
    return this.getStatus(customDir);
  }

  async synthesizeSegment(
    options: TtsLocalSynthesizeOptions
  ): Promise<{ pcm: Buffer; sampleRate: number }> {
    const layout = await this.resolveLayout(options.customDir);
    if (
      !layout.executable ||
      !layout.model ||
      !layout.voices ||
      !layout.tokens ||
      !layout.dataDir
    )
      throw new Error("本地朗读组件尚未安装，请先在朗读设置中安装。");
    const binDir = dirname(layout.executable);
    const runtimeBase = dirname(binDir);
    const envKey =
      this.platform === "win32"
        ? "PATH"
        : this.platform === "darwin"
          ? "DYLD_LIBRARY_PATH"
          : "LD_LIBRARY_PATH";
    const existing = process.env[envKey];
    const libraryDirs = [
      binDir,
      join(runtimeBase, "lib"),
      join(runtimeBase, "bin")
    ];
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      [envKey]: [existing, ...libraryDirs]
        .filter((entry): entry is string => Boolean(entry))
        .join(process.platform === "win32" ? ";" : ":")
    };
    const temporaryDir = join(layout.root, ".tmp");
    await mkdir(temporaryDir, { recursive: true, mode: 0o700 });
    const output = join(temporaryDir, `tts-${randomUUID()}.wav`);
    try {
      const args = [
        `--kokoro-model=${layout.model}`,
        `--kokoro-voices=${layout.voices}`,
        `--kokoro-tokens=${layout.tokens}`,
        `--kokoro-data-dir=${layout.dataDir}`,
        ...(layout.lexicons.length > 0
          ? [`--kokoro-lexicon=${layout.lexicons.join(",")}`]
          : []),
        ...(layout.dictDir ? [`--kokoro-dict-dir=${layout.dictDir}`] : []),
        "--num-threads=2",
        `--sid=${clampedSid(options.voice)}`,
        `--output-filename=${output}`,
        options.text
      ];
      await runFile(layout.executable, args, {
        env,
        signal: options.signal,
        timeoutMs: 120_000
      }).catch((error: unknown) => {
        if (options.signal.aborted) throw error;
        const code = errorCode(error);
        if (code === "ENOENT")
          throw new Error("本地朗读组件损坏，请重新安装。");
        throw new Error("本地朗读合成失败，请检查音色设置或重新安装组件。");
      });
      const wav = await readFile(output);
      const extracted = extractPcm16FromWavOrRaw(wav);
      if (extracted.pcm.length === 0)
        throw new Error("本地朗读没有生成音频，请重新安装组件。");
      return extracted;
    } finally {
      await rm(output, { force: true }).catch(() => undefined);
    }
  }
}

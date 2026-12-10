import {
  MarketplaceLoginInputSchema,
  MarketplaceRegisterInputSchema,
  MarketplaceSessionSchema,
  MarketplaceUserSchema,
  type MarketplaceLoginInput,
  type MarketplaceRegisterInput,
  type MarketplaceSession,
  type MarketplaceUser
} from "@deepwrite/contracts";
import { safeStorage } from "electron";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { DEEPWRITE_PUBLIC_DATA_API_BASE_URL } from "./deepwrite-public-data-config";
import {
  requestMarketplace,
  type MarketplaceRequestOptions
} from "./marketplace-request";
import { electronRemoteFetch } from "./electron-remote-fetch";

import {
  MarketplaceBindEmailInputSchema,
  MarketplaceEmailCodeInputSchema,
  MarketplaceEmailCodeResultSchema,
  MarketplaceEmailLoginInputSchema,
  MarketplacePasswordResetInputSchema,
  type MarketplaceBindEmailInput,
  type MarketplaceEmailCodeInput,
  type MarketplaceEmailCodeResult,
  type MarketplaceEmailLoginInput,
  type MarketplacePasswordResetInput
} from "@deepwrite/contracts";
import type {
  MarketplaceClientOptions,
  MarketplaceFetcher,
  SecureStorageLike,
  StoredMarketplaceSession
} from "./marketplace-client-options";
import { normalizeBaseUrl } from "./marketplace-http";
import {
  asRecord,
  MarketplaceClientError,
  normalizeUser,
  requiredString
} from "./marketplace-response";

const MARKETPLACE_SESSION_FILE_VERSION = 1;
export class MarketplaceAccountClient {
  private readonly baseUrl: string;
  private readonly fetcher: MarketplaceFetcher;
  private readonly storage: SecureStorageLike;
  private readonly now: () => number;
  private readonly sessionPath: string;
  private readonly loadPromise: Promise<void>;
  private sessionFileWrite = Promise.resolve();
  private token: string | undefined;
  private expiresAt: string | undefined;
  private user: MarketplaceUser | undefined;
  private persistent = false;

  constructor(userDataPath: string, options: MarketplaceClientOptions = {}) {
    this.baseUrl = normalizeBaseUrl(
      options.baseUrl ?? DEEPWRITE_PUBLIC_DATA_API_BASE_URL
    );
    this.fetcher = options.fetcher ?? electronRemoteFetch;
    this.storage = options.secureStorage ?? safeStorage;
    this.now = options.now ?? Date.now;
    this.sessionPath = join(userDataPath, "config", "marketplace-session.json");
    this.loadPromise = this.loadSession();
  }

  get insecureTransport(): boolean {
    return new URL(this.baseUrl).protocol === "http:";
  }

  async session(preferCached = false): Promise<MarketplaceSession> {
    await this.loadPromise;
    if (!this.token) return this.sessionSnapshot();
    if (this.isExpired()) return this.clearSession();
    if (preferCached && this.user) return this.sessionSnapshot();
    const requestedToken = this.token;
    const requestedUser = this.user;
    try {
      const user = normalizeUser(
        await this.request("GET", "/market/v1/me", { authenticated: true })
      );
      if (this.token === requestedToken && this.user === requestedUser) {
        await this.updateSessionUser(user);
      }
      return this.sessionSnapshot();
    } catch (error: unknown) {
      if (
        error instanceof MarketplaceClientError &&
        error.code === "marketplace.unauthorized"
      ) {
        return this.sessionSnapshot();
      }
      throw error;
    }
  }

  async register(input: MarketplaceRegisterInput): Promise<MarketplaceSession> {
    const parsed = MarketplaceRegisterInputSchema.parse(input);
    const data = asRecord(
      await this.request("POST", "/market/v1/auth/register", {
        authenticated: false,
        body: {
          username: parsed.username,
          password: parsed.password,
          display_name: parsed.displayName ?? "",
          email: parsed.email,
          email_code: parsed.emailCode
        }
      }),
      "注册结果"
    );
    await this.acceptAuthentication(data);
    return this.sessionSnapshot();
  }

  async login(input: MarketplaceLoginInput): Promise<MarketplaceSession> {
    const parsed = MarketplaceLoginInputSchema.parse(input);
    const data = asRecord(
      await this.request("POST", "/market/v1/auth/login", {
        authenticated: false,
        body: parsed
      }),
      "登录结果"
    );
    await this.acceptAuthentication(data);
    return this.sessionSnapshot();
  }

  async loginWithEmailCode(
    input: MarketplaceEmailLoginInput
  ): Promise<MarketplaceSession> {
    const parsed = MarketplaceEmailLoginInputSchema.parse(input);
    const data = asRecord(
      await this.request("POST", "/market/v1/auth/login/code", {
        authenticated: false,
        body: { email: parsed.email, email_code: parsed.emailCode }
      }),
      "登录结果"
    );
    await this.acceptAuthentication(data);
    return this.sessionSnapshot();
  }

  /** Issues no session: the server revokes every token, so the user signs in again. */
  async resetPassword(input: MarketplacePasswordResetInput): Promise<void> {
    const parsed = MarketplacePasswordResetInputSchema.parse(input);
    await this.request("POST", "/market/v1/auth/password-reset", {
      authenticated: false,
      body: {
        email: parsed.email,
        email_code: parsed.emailCode,
        new_password: parsed.newPassword
      }
    });
  }

  async sendEmailCode(
    input: MarketplaceEmailCodeInput
  ): Promise<MarketplaceEmailCodeResult> {
    const parsed = MarketplaceEmailCodeInputSchema.parse(input);
    const raw = asRecord(
      await this.request(
        "POST",
        parsed.purpose === "register"
          ? "/market/v1/auth/register/email-code"
          : parsed.purpose === "login"
            ? "/market/v1/auth/login/email-code"
            : parsed.purpose === "password-reset"
              ? "/market/v1/auth/password-reset/email-code"
              : "/market/v1/me/email-code",
        {
          authenticated: parsed.purpose === "account",
          body: { email: parsed.email }
        }
      ),
      "验证码发送结果"
    );
    return MarketplaceEmailCodeResultSchema.parse({
      expiresIn: raw.expires_in,
      retryAfter: raw.retry_after
    });
  }
  async bindEmail(
    input: MarketplaceBindEmailInput
  ): Promise<MarketplaceSession> {
    const parsed = MarketplaceBindEmailInputSchema.parse(input);
    await this.loadPromise;
    const token = this.token;
    const user = normalizeUser(
      await this.request("PUT", "/market/v1/me/email", {
        authenticated: true,
        body: { email: parsed.email, email_code: parsed.emailCode }
      })
    );
    if (this.token !== token || user.id !== this.user?.id)
      throw new MarketplaceClientError(
        "marketplace.session_changed",
        "登录状态已变化，请重新操作。"
      );
    await this.updateSessionUser(user);
    return this.sessionSnapshot();
  }

  async logout(): Promise<MarketplaceSession> {
    await this.loadPromise;
    const requestedToken = this.token;
    if (requestedToken) {
      try {
        await this.request("DELETE", "/market/v1/auth/session", {
          authenticated: true
        });
      } catch (error: unknown) {
        if (
          !(error instanceof MarketplaceClientError) ||
          error.code !== "marketplace.unauthorized"
        ) {
          throw error;
        }
      }
    }
    if (this.token !== requestedToken) return this.sessionSnapshot();
    return this.clearSession();
  }

  /**
   * Sends a marketplace request with this client's session. Other plazas on
   * the same server (the agent team plaza) reuse it so sign-in is shared.
   */
  async request(
    method: string,
    path: string,
    options: MarketplaceRequestOptions
  ): Promise<unknown> {
    await this.loadPromise;
    const headers = new Headers({ Accept: "application/json" });
    let requestedToken: string | undefined;
    if (options.body !== undefined) {
      headers.set("Content-Type", "application/json");
    }
    if (options.authenticated !== false && this.token && !this.isExpired()) {
      requestedToken = this.token;
      headers.set("Authorization", `Bearer ${requestedToken}`);
    } else if (options.authenticated === true) {
      await this.clearSession();
      throw new MarketplaceClientError(
        "marketplace.unauthorized",
        "请先登录技能广场。",
        401
      );
    }
    return requestMarketplace(
      {
        baseUrl: this.baseUrl,
        fetcher: this.fetcher,
        onUnauthorized: async () => {
          if (this.token === requestedToken) await this.clearSession();
        }
      },
      method,
      path,
      options,
      headers,
      requestedToken
    );
  }

  /** Binary backups share the marketplace session; credentials never leave Main. */
  async fetchBackup(
    url: string | URL | Request,
    init?: RequestInit
  ): Promise<Response> {
    const allowed = ["manifest.json", "snapshot.zip"].map(
      (file) => `${this.baseUrl}/deepwrite/v1/backups/${file}`
    );
    if (
      !allowed.includes(String(url)) ||
      !["GET", "PUT"].includes(init?.method ?? "GET") ||
      this.insecureTransport
    ) {
      throw new Error("云端备份请求地址无效。");
    }
    await this.loadPromise;
    if (!this.token || this.isExpired()) {
      await this.clearSession();
      throw new MarketplaceClientError(
        "marketplace.unauthorized",
        "请先登录后使用云备份。",
        401
      );
    }
    const requestedToken = this.token;
    const headers = new Headers(init?.headers);
    headers.set("Authorization", `Bearer ${requestedToken}`);
    const response = await this.fetcher(String(url), {
      ...init,
      headers,
      redirect: "error",
      cache: "no-store"
    });
    if (response.status === 401) {
      await response.body?.cancel();
      if (this.token === requestedToken) await this.clearSession();
      throw new MarketplaceClientError(
        "marketplace.unauthorized",
        "登录已失效，请重新登录后使用云备份。",
        401
      );
    }
    return response;
  }

  private async acceptAuthentication(
    data: Record<string, unknown>
  ): Promise<void> {
    const token = requiredString(data, "token");
    const expiresAt =
      data.expires_at === null ? undefined : requiredString(data, "expires_at");
    const user = normalizeUser(data.user);
    if (
      !token.startsWith("dw_user_") ||
      (expiresAt !== undefined && !Number.isFinite(Date.parse(expiresAt)))
    ) {
      throw new MarketplaceClientError(
        "marketplace.invalid_response",
        "技能广场登录响应无效。"
      );
    }
    this.token = token;
    this.expiresAt = expiresAt;
    this.user = user;
    this.persistent = false;
    await this.persistSession();
  }

  private async updateSessionUser(user: MarketplaceUser): Promise<void> {
    if (JSON.stringify(user) === JSON.stringify(this.user)) return;
    this.user = user;
    // Refreshes also upgrade token-only files from previous versions. A failed
    // profile cache write leaves their existing encrypted login usable.
    if (this.persistent) await this.persistSession().catch(() => undefined);
  }

  private sessionSnapshot(): MarketplaceSession {
    return MarketplaceSessionSchema.parse({
      authenticated: Boolean(this.token && this.user && !this.isExpired()),
      ...(this.token && this.user && !this.isExpired()
        ? { user: this.user, expiresAt: this.expiresAt }
        : {}),
      persistent: this.persistent,
      insecureTransport: this.insecureTransport
    });
  }

  private isExpired(): boolean {
    return (
      this.expiresAt !== undefined &&
      (!Number.isFinite(Date.parse(this.expiresAt)) ||
        Date.parse(this.expiresAt) <= this.now())
    );
  }

  private async loadSession(): Promise<void> {
    if (!this.storage.isEncryptionAvailable()) return;
    try {
      const raw = asRecord(
        JSON.parse(await readFile(this.sessionPath, "utf8")) as unknown,
        "本地会话"
      );
      if (
        raw.version !== MARKETPLACE_SESSION_FILE_VERSION ||
        typeof raw.encryptedToken !== "string" ||
        (raw.expiresAt !== undefined &&
          (typeof raw.expiresAt !== "string" ||
            !Number.isFinite(Date.parse(raw.expiresAt))))
      ) {
        return;
      }
      const token = this.storage.decryptString(
        Buffer.from(raw.encryptedToken, "base64")
      );
      if (!token.startsWith("dw_user_")) return;
      this.token = token;
      this.expiresAt = raw.expiresAt as string | undefined;
      this.persistent = true;
      if (this.isExpired()) {
        await this.clearSession();
      } else if (typeof raw.encryptedUser === "string") {
        try {
          const json = this.storage.decryptString(
            Buffer.from(raw.encryptedUser, "base64")
          );
          this.user = MarketplaceUserSchema.parse(JSON.parse(json));
        } catch {
          // Keep the token and recover the profile through /me on the next read.
        }
      }
    } catch {
      this.token = undefined;
      this.expiresAt = undefined;
      this.persistent = false;
    }
  }

  private async persistSession(): Promise<void> {
    const token = this.token;
    if (!token || !this.user || !this.storage.isEncryptionAvailable()) {
      return;
    }
    const stored: StoredMarketplaceSession = {
      version: MARKETPLACE_SESSION_FILE_VERSION,
      encryptedToken: this.storage.encryptString(token).toString("base64"),
      encryptedUser: this.storage
        .encryptString(JSON.stringify(this.user))
        .toString("base64"),
      ...(this.expiresAt ? { expiresAt: this.expiresAt } : {})
    };
    await this.queueSessionFileWrite(async () => {
      await mkdir(dirname(this.sessionPath), { recursive: true });
      const temporary = `${this.sessionPath}.tmp-${process.pid}-${this.now()}`;
      await writeFile(temporary, `${JSON.stringify(stored, null, 2)}\n`, {
        encoding: "utf8",
        mode: 0o600
      });
      await rename(temporary, this.sessionPath);
    });
    if (this.token === token) this.persistent = true;
  }

  private queueSessionFileWrite(operation: () => Promise<void>): Promise<void> {
    const write = this.sessionFileWrite.then(operation);
    this.sessionFileWrite = write.catch(() => undefined);
    return write;
  }

  private async clearSession(): Promise<MarketplaceSession> {
    this.token = undefined;
    this.expiresAt = undefined;
    this.user = undefined;
    this.persistent = false;
    await this.queueSessionFileWrite(() =>
      unlink(this.sessionPath).catch(() => undefined)
    );
    return this.sessionSnapshot();
  }
}

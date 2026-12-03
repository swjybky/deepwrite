import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { messages } from "./messages";
import { ensureMessageCatalogLoaded } from "./load-messages";
import {
  i18n,
  isMessageCatalogLoaded,
  resetLoadedMessageCatalogs,
  setAppLanguage,
  t
} from "./index";

vi.mock("virtual:deepwrite-locale-resources", () => ({
  default: Object.fromEntries(
    (["zh-CN", "en-US"] as const).map((locale) => [
      locale,
      {
        url: `file:///application/locales/${locale}.json`,
        schema: "build-time-validated",
        sections: Object.keys(messages[locale])
      }
    ])
  )
}));

type Response = { status: number; response: unknown } | "network" | "timeout";
const requests: FakeRequest[] = [];
class FakeRequest {
  url = "";
  status = 0;
  response: unknown;
  onload?: () => void;
  onerror?: () => void;
  ontimeout?: () => void;
  open(_method: string, url: string): void {
    this.url = url;
  }
  send(): void {
    requests.push(this);
  }
  finish(result: Response): void {
    if (result === "network") this.onerror?.();
    else if (result === "timeout") this.ontimeout?.();
    else {
      this.status = result.status;
      this.response = result.response;
      this.onload?.();
    }
  }
}

function finishRequest(index: number, result: Response): void {
  requests[index]!.finish(result);
}

beforeEach(() => {
  resetLoadedMessageCatalogs();
  vi.stubGlobal("XMLHttpRequest", FakeRequest);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  requests.length = 0;
  setAppLanguage("zh-CN", "zh-CN");
});

describe("language resource loading", () => {
  it("loads only the active locale before mount without running runtime SHA-256", async () => {
    const register = vi.spyOn(i18n.global, "setLocaleMessage");
    const digest = vi.spyOn(crypto.subtle, "digest");

    const loading = ensureMessageCatalogLoaded("zh-CN");
    expect(requests.map((request) => request.url)).toEqual([
      "file:///application/locales/zh-CN.json"
    ]);
    finishRequest(0, { status: 0, response: messages["zh-CN"] });
    await loading;

    expect(register).toHaveBeenCalledTimes(1);
    expect(digest).not.toHaveBeenCalled();
    expect(isMessageCatalogLoaded("zh-CN")).toBe(true);
    expect(isMessageCatalogLoaded("en-US")).toBe(false);
    expect(t("foundation.language")).toBe("语言");
  });

  it("lazily loads and deduplicates the second locale when switching languages", async () => {
    const register = vi.spyOn(i18n.global, "setLocaleMessage");

    const first = ensureMessageCatalogLoaded("en-US");
    const duplicate = ensureMessageCatalogLoaded("en-US");
    expect(requests.map((request) => request.url)).toEqual([
      "file:///application/locales/en-US.json"
    ]);
    finishRequest(0, { status: 200, response: messages["en-US"] });
    await Promise.all([first, duplicate]);

    expect(register).toHaveBeenCalledTimes(1);
    expect(isMessageCatalogLoaded("en-US")).toBe(true);
    setAppLanguage("en-US", "zh-CN");
    expect(t("foundation.language")).toBe("Language");

    // Subsequent loads for an already loaded locale perform no XHR.
    await ensureMessageCatalogLoaded("en-US");
    expect(requests).toHaveLength(1);
  });

  it.each(["network", "timeout"] as const)(
    "rejects %s failures without registering partial catalogs and allows retry",
    async (failure) => {
      const register = vi.spyOn(i18n.global, "setLocaleMessage");
      const loading = ensureMessageCatalogLoaded("en-US");
      const rejected = expect(loading).rejects.toThrow("resources");
      finishRequest(0, failure);
      await rejected;
      expect(register).not.toHaveBeenCalled();
      expect(isMessageCatalogLoaded("en-US")).toBe(false);

      const retry = ensureMessageCatalogLoaded("en-US");
      finishRequest(1, { status: 200, response: messages["en-US"] });
      await retry;
      expect(isMessageCatalogLoaded("en-US")).toBe(true);
    }
  );

  it.each([{}, [], { foundation: { language: "Language" } }])(
    "rejects malformed or incomplete catalogs before registration: %j",
    async (response) => {
      const register = vi.spyOn(i18n.global, "setLocaleMessage");
      const loading = ensureMessageCatalogLoaded("en-US");
      const rejected = expect(loading).rejects.toThrow("catalog");
      finishRequest(0, { status: 200, response });
      await rejected;
      expect(register).not.toHaveBeenCalled();
      expect(isMessageCatalogLoaded("en-US")).toBe(false);
    }
  );
});

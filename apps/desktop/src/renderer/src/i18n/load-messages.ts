import resources from "virtual:deepwrite-locale-resources";
import type { AppLocale } from "../../../localization/locale";
import type { MessageSchema } from "./messages";
import { isMessageCatalogLoaded, registerMessageCatalog } from "./index";

interface LocaleResourceEntry {
  url: string;
  schema: string;
  sections?: readonly string[];
}

const pendingCatalogLoads = new Map<AppLocale, Promise<void>>();

/** XHR supports packaged file:// assets as well as the Vite development server. */
function readCatalog(url: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("GET", url);
    request.responseType = "json";
    request.timeout = 15_000;
    request.onload = () => {
      if (
        (request.status === 0 || request.status === 200) &&
        request.response &&
        typeof request.response === "object"
      ) {
        resolve(request.response);
      } else
        reject(
          new Error("The application language resources could not be read.")
        );
    };
    request.onerror = () =>
      reject(
        new Error("The application language resources could not be loaded.")
      );
    request.ontimeout = () =>
      reject(
        new Error("Loading the application language resources timed out.")
      );
    request.send();
  });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Build-time tests and the Vite resource plugin already validate every key in
 * each catalog. Runtime checks only the top-level section structure in O(1)
 * instead of walking 7,000+ keys and running SHA-256 before first paint.
 */
function hasExpectedCatalogSections(
  value: unknown,
  expectedSections: readonly string[]
): value is MessageSchema {
  if (!isPlainObject(value)) return false;
  const required =
    expectedSections.length > 0
      ? expectedSections
      : ["foundation", "extras", "workspace", "components"];
  for (const section of required) {
    const entry = value[section];
    if (!isPlainObject(entry) || Object.keys(entry).length === 0) {
      return false;
    }
  }
  return true;
}

/**
 * Loads one locale's full message catalog on demand and registers it with
 * vue-i18n. Concurrent calls for the same locale share one request.
 */
export function ensureMessageCatalogLoaded(language: AppLocale): Promise<void> {
  if (isMessageCatalogLoaded(language)) return Promise.resolve();
  const inFlight = pendingCatalogLoads.get(language);
  if (inFlight) return inFlight;

  const entry = (resources as Partial<Record<AppLocale, LocaleResourceEntry>>)[
    language
  ];
  if (!entry) {
    return Promise.reject(
      new Error(`Missing language resource entry for ${language}.`)
    );
  }

  const loading = readCatalog(entry.url)
    .then((messages) => {
      if (!hasExpectedCatalogSections(messages, entry.sections ?? [])) {
        throw new Error("The application language catalog is incomplete.");
      }
      registerMessageCatalog(language, messages);
    })
    .finally(() => {
      if (pendingCatalogLoads.get(language) === loading) {
        pendingCatalogLoads.delete(language);
      }
    });

  pendingCatalogLoads.set(language, loading);
  return loading;
}

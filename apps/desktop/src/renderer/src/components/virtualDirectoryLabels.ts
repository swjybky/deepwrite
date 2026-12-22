import { createScopedTranslator } from "../i18n";
import type {
  VirtualDirectoryBookStatus,
  VirtualDirectoryConflict
} from "@deepwrite/contracts";
export const vdirT = createScopedTranslator("components.settingsPage.vdir");
export const tones: Record<VirtualDirectoryBookStatus, string> = {
  syncing: "success",
  paused: "muted",
  warning: "warning",
  error: "danger"
};
const normalizeLineEndings = (text: string) => text.replace(/\r\n/gu, "\n");
export function countConflictChars(text: string) {
  return Array.from(normalizeLineEndings(text).replace(/\s+/gu, "")).length;
}
export function summarizeConflict(conflict: VirtualDirectoryConflict) {
  const localNorm = normalizeLineEndings(conflict.localText);
  const truthNorm = normalizeLineEndings(conflict.truthText);
  const identical = localNorm === truthNorm;
  const localChars = countConflictChars(localNorm);
  const truthChars = countConflictChars(truthNorm);
  return {
    identical,
    localChars,
    truthChars,
    diff: localChars - truthChars
  };
}
export function formatConflictTime(iso?: string) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  return sameDay
    ? time
    : `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

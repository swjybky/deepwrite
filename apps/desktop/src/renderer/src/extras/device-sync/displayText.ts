import type {
  SyncDisplayText,
  SyncIssue,
  SyncProgress
} from "@deepwrite/contracts/renderer";
import { syncItemTitle } from "./presentation";
import { registerFeatureMessages } from "../../i18n";
import deviceSyncServiceZh from "../../../../localization/device-sync/zh-CN";
import deviceSyncServiceEn from "../../../../localization/device-sync/en-US";

const serviceT = registerFeatureMessages<
  Record<keyof typeof deviceSyncServiceZh, string>
>("extras.deviceSyncService", {
  "zh-CN": deviceSyncServiceZh,
  "en-US": deviceSyncServiceEn
});

export function syncText(text: SyncDisplayText): string {
  return serviceT(text.code, text.params);
}

export function syncProgressText(progress: SyncProgress): string {
  return progress.titleText ? syncText(progress.titleText) : progress.title;
}

export function syncIssueTitle(issue: SyncIssue): string {
  return issue.reason === "first-sync"
    ? syncText({ code: "firstPreview" })
    : issue.titleText
      ? syncText(issue.titleText)
      : syncItemTitle(issue);
}

export function syncIssueText(issue: SyncIssue): string {
  return issue.messageText ? syncText(issue.messageText) : issue.message;
}

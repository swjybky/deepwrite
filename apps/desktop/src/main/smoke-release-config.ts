import { DEEPWRITE_PUBLIC_DATA_API_CONFIGURED } from "./deepwrite-public-data-config";

export function smokeReleaseConfig(
  environment: NodeJS.ProcessEnv = process.env
) {
  if (environment.DEEPWRITE_REQUIRE_RELEASE_CONFIG !== "1") return undefined;
  if (environment.DEEPWRITE_APP_MODE !== "runtime") {
    throw new Error("Release config smoke requires runtime application mode.");
  }
  if (!DEEPWRITE_PUBLIC_DATA_API_CONFIGURED) {
    throw new Error(
      "Release config smoke: bundled public service configuration is missing."
    );
  }
  return { status: "ok", publicData: true } as const;
}

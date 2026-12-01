import type { SubagentDwPreset } from "@deepwrite/contracts/renderer";
import { isRecord } from "@deepwrite/shared";

function text(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

export function parseStoredDwPreset(
  value: unknown
): SubagentDwPreset | undefined {
  if (!isRecord(value)) return undefined;
  const presetName = text(value.presetName);
  const personaName = text(value.personaName);
  const modeName = text(value.modeName);
  if (
    presetName === undefined ||
    personaName === undefined ||
    modeName === undefined ||
    !Array.isArray(value.variants)
  ) {
    return undefined;
  }
  const variants = value.variants.flatMap((item) =>
    isRecord(item) &&
    typeof item.group === "string" &&
    (item.variant === null || typeof item.variant === "string")
      ? [{ group: item.group, variant: item.variant as string | null }]
      : []
  );
  const warnings = Array.isArray(value.warnings)
    ? value.warnings.filter((item): item is string => typeof item === "string")
    : [];
  return {
    presetName,
    personaName,
    modeName,
    variants,
    ...(text(value.world) !== undefined ? { world: text(value.world)! } : {}),
    ...(text(value.deduction) !== undefined
      ? { deduction: text(value.deduction)! }
      : {}),
    ...(text(value.delivery) !== undefined
      ? { delivery: text(value.delivery)! }
      : {}),
    ...(warnings.length > 0 ? { warnings } : {})
  };
}

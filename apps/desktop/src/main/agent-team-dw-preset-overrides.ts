/**
 * Per-member variant overrides for DW preset members were retired: a member
 * now follows its preset's modes, and versions are managed in the preset
 * itself. Clears any stored overrides in place and reports whether one was
 * cleared, so old catalogs stop pinning versions the user can no longer see.
 */
export function clearDwPresetVariantOverrides(value: unknown): boolean {
  if (Array.isArray(value))
    return value.reduce<boolean>(
      (changed, item) => clearDwPresetVariantOverrides(item) || changed,
      false
    );
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  const dwPreset = record.dwPreset as Record<string, unknown> | undefined;
  if (dwPreset && typeof dwPreset === "object") {
    const overrides = dwPreset.variantOverrides;
    if (
      overrides &&
      typeof overrides === "object" &&
      Object.keys(overrides).length > 0
    ) {
      dwPreset.variantOverrides = {};
      return true;
    }
    return false;
  }
  return Object.values(record).reduce<boolean>(
    (changed, child) => clearDwPresetVariantOverrides(child) || changed,
    false
  );
}

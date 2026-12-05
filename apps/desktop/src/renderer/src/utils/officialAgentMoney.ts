import type {
  OfficialAgentModelPricing,
  OfficialAgentTransferPolicy
} from "@deepwrite/contracts/renderer";

export type OfficialAgentPricingRateTone = "discount" | "standard";

export interface OfficialAgentPricingRate {
  rateMicros: bigint;
  rateText: string;
  tone: OfficialAgentPricingRateTone;
}

export type OfficialAgentPriceKind =
  "input" | "output" | "cacheRead" | "cacheWrite";

export interface OfficialAgentModelPriceEntry {
  kind: OfficialAgentPriceKind;
  officialUsd: string;
  actualCny: string | null;
}

const PRICE_KINDS: readonly OfficialAgentPriceKind[] = [
  "input",
  "output",
  "cacheRead",
  "cacheWrite"
];

/**
 * Exact integer CNY -> USD conversion matching DeepwriteApi's
 * TransferModelQuotaToAgent (`floor((cny_micros * 1_000_000) / cny_per_usd_micros)`).
 */
export function parseDecimalMicros(raw: string): bigint | null {
  const trimmed = raw.trim();
  if (!/^\d+(?:\.\d{1,6})?$/u.test(trimmed)) return null;
  const [whole = "0", frac = ""] = trimmed.split(".");
  return BigInt(whole) * 1_000_000n + BigInt(frac.padEnd(6, "0"));
}

export function formatMicrosDecimal(
  micros: bigint | number,
  options: { minDecimals?: number; maxDecimals?: number } = {}
): string {
  const minDecimals = options.minDecimals ?? 2;
  const maxDecimals = options.maxDecimals ?? 6;
  const value =
    typeof micros === "bigint" ? micros : BigInt(Math.round(micros));
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const whole = abs / 1_000_000n;
  const frac = (abs % 1_000_000n).toString().padStart(6, "0");
  let trimmedFrac = frac.slice(0, maxDecimals).replace(/0+$/u, "");
  if (trimmedFrac.length < minDecimals) {
    trimmedFrac = trimmedFrac.padEnd(minDecimals, "0");
  }
  const sign = negative ? "-" : "";
  return trimmedFrac.length > 0
    ? `${sign}${whole}.${trimmedFrac}`
    : `${sign}${whole}`;
}

export function previewCnyToUsd(
  amountCny: string,
  cnyPerUsdMicros: number
): { cnyMicros: bigint; usdMicros: bigint; formattedUsd: string } | null {
  if (!Number.isInteger(cnyPerUsdMicros) || cnyPerUsdMicros <= 0) return null;
  const cnyMicros = parseDecimalMicros(amountCny);
  if (cnyMicros === null || cnyMicros <= 0n) return null;
  const usdMicros = (cnyMicros * 1_000_000n) / BigInt(cnyPerUsdMicros);
  return {
    cnyMicros,
    usdMicros,
    formattedUsd: `$${formatMicrosDecimal(usdMicros, {
      minDecimals: 2,
      maxDecimals: 4
    })}`
  };
}

export function formatUsdAmount(
  raw: string | null | undefined,
  options: { minDecimals?: number; maxDecimals?: number } = {
    minDecimals: 2,
    maxDecimals: 4
  }
): string {
  if (!raw) return "--";
  const micros = parseDecimalMicros(raw);
  if (micros === null) return `$${raw}`;
  return `$${formatMicrosDecimal(micros, options)}`;
}

export function formatCnyAmount(
  raw: string | number | null | undefined
): string {
  if (raw === null || raw === undefined || raw === "") return "--";
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return "--";
    return `¥${raw.toFixed(2)}`;
  }
  const micros = parseDecimalMicros(raw);
  if (micros === null) return `¥${raw}`;
  return `¥${formatMicrosDecimal(micros, { minDecimals: 2, maxDecimals: 2 })}`;
}

export function formatStorageBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value >= 100 || index === 0 ? Math.round(value) : value.toFixed(1)} ${units[index]}`;
}

export function resolveOfficialAgentPricingRate(
  policy:
    | Pick<OfficialAgentTransferPolicy, "cnyPerUsd" | "cnyPerUsdMicros">
    | null
    | undefined
): OfficialAgentPricingRate | null {
  if (!policy) return null;
  let rateMicros: bigint | null = null;
  if (
    Number.isSafeInteger(policy.cnyPerUsdMicros) &&
    policy.cnyPerUsdMicros > 0
  ) {
    rateMicros = BigInt(policy.cnyPerUsdMicros);
  } else {
    const parsed = parseDecimalMicros(policy.cnyPerUsd);
    if (parsed !== null && parsed > 0n) {
      rateMicros = parsed;
    }
  }
  if (rateMicros === null) return null;
  return {
    rateMicros,
    rateText: formatMicrosDecimal(rateMicros, {
      minDecimals: 0,
      maxDecimals: 6
    }),
    tone: rateMicros < 1_000_000n ? "discount" : "standard"
  };
}

export function formatCompactUsdPrice(rawUsd: string): string {
  const micros = parseDecimalMicros(rawUsd);
  if (micros !== null) {
    return `$${formatMicrosDecimal(micros, { minDecimals: 0, maxDecimals: 6 })}`;
  }
  return `$${rawUsd.trim()}`;
}

export function convertUsdPricePerMillionToCny(
  rawUsd: string,
  rateMicros: bigint
): string | null {
  if (rateMicros <= 0n) return null;
  const usdMicros = parseDecimalMicros(rawUsd);
  if (usdMicros === null) return null;
  const cnyMicros = (usdMicros * rateMicros + 500_000n) / 1_000_000n;
  return `¥${formatMicrosDecimal(cnyMicros, { minDecimals: 0, maxDecimals: 6 })}`;
}

export function buildOfficialAgentModelPricingEntries(
  pricing: OfficialAgentModelPricing | null | undefined,
  rate: OfficialAgentPricingRate | null
): OfficialAgentModelPriceEntry[] | null {
  if (!pricing) return null;
  return PRICE_KINDS.map((kind) => ({
    kind,
    officialUsd: formatCompactUsdPrice(pricing[kind]),
    actualCny: rate
      ? convertUsdPricePerMillionToCny(pricing[kind], rate.rateMicros)
      : null
  }));
}

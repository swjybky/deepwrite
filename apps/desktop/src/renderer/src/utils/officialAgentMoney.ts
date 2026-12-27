import type {
  ModelConfig,
  OfficialAgentModelPricing,
  OfficialAgentTransferPolicy
} from "@deepwrite/contracts/renderer";

export type ModelTokenPrices =
  | { cny: Pick<ModelConfig, "input" | "output" | "cnyPerUsdMicros"> }
  | { usd: Pick<OfficialAgentModelPricing, "input" | "output"> };

type PricingPolicy = Pick<
  OfficialAgentTransferPolicy,
  "cnyPerUsd" | "cnyPerUsdMicros"
>;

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

function pricingRateMicros(policy?: PricingPolicy | null): bigint | null {
  if (!policy) return null;
  if (
    policy.cnyPerUsdMicros &&
    policy.cnyPerUsdMicros > 0 &&
    Number.isSafeInteger(policy.cnyPerUsdMicros)
  ) {
    return BigInt(policy.cnyPerUsdMicros);
  }
  return parseDecimalMicros(policy.cnyPerUsd);
}

export function formatModelTokenPrices(
  prices: ModelTokenPrices,
  locale: string,
  policy?: PricingPolicy | null
): { input: string; output: string } | null {
  const usd = locale === "en-US";
  const symbol = usd ? "$" : "¥";
  const sourceUsd = "usd" in prices;
  const convert = usd !== sourceUsd;
  const { input, output } = sourceUsd ? prices.usd : prices.cny;
  const catalogRate = sourceUsd ? undefined : prices.cny.cnyPerUsdMicros;
  const rate = catalogRate ? BigInt(catalogRate) : pricingRateMicros(policy);
  if (input === undefined && output === undefined) return null;

  function price(raw: string | number | undefined): string {
    if (raw === undefined) return "—";
    let micros = parseDecimalMicros(String(raw));
    if (micros === null) return "—";
    if (convert && micros > 0n) {
      if (!rate) return "—";
      // Shorten recurring USD quotes to three decimals, keeping micro precision for tiny prices.
      const numerator = micros * (usd ? 1_000_000n : rate);
      const denominator = usd ? rate : 1_000_000n;
      const step = usd && numerator >= 100_000n * denominator ? 1_000n : 1n;
      const divisor = denominator * step;
      micros = ((numerator + divisor / 2n) / divisor) * step;
      if (micros === 0n) return `<${symbol}0.000001`;
    }
    return `${symbol}${formatMicrosDecimal(micros, { minDecimals: 0 })}`;
  }

  return { input: price(input), output: price(output) };
}

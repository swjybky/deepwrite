import { describe, expect, it } from "vitest";
import {
  buildOfficialAgentModelPricingEntries,
  formatCnyAmount,
  formatStorageBytes,
  formatUsdAmount,
  previewCnyToUsd,
  resolveOfficialAgentPricingRate
} from "./officialAgentMoney";

describe("officialAgentMoney", () => {
  it("computes exact floor BigInt CNY -> USD previews", () => {
    expect(previewCnyToUsd("36.00", 7_200_000)).toEqual({
      cnyMicros: 36_000_000n,
      usdMicros: 5_000_000n,
      formattedUsd: "$5.00"
    });
    expect(previewCnyToUsd("1", 7_200_000)).toEqual({
      cnyMicros: 1_000_000n,
      usdMicros: 138_888n,
      formattedUsd: "$0.1388"
    });
    expect(previewCnyToUsd("abc", 7_200_000)).toBeNull();
    expect(previewCnyToUsd("0", 7_200_000)).toBeNull();
  });

  it("formats USD, CNY, and storage bytes cleanly", () => {
    expect(formatUsdAmount("7.455000")).toBe("$7.455");
    expect(formatUsdAmount("0")).toBe("$0.00");
    expect(formatCnyAmount("74.5")).toBe("¥74.50");
    expect(formatStorageBytes(512)).toBe("512 B");
    expect(formatStorageBytes(12_450)).toBe("12.2 KB");
    expect(formatStorageBytes(2 * 1024 * 1024)).toBe("2.0 MB");
  });

  it("resolves pricing rate and tone from transfer policy", () => {
    expect(
      resolveOfficialAgentPricingRate({
        cnyPerUsd: "0.8",
        cnyPerUsdMicros: 800_000
      })
    ).toEqual({
      rateMicros: 800_000n,
      rateText: "0.8",
      tone: "discount"
    });

    expect(
      resolveOfficialAgentPricingRate({
        cnyPerUsd: "1",
        cnyPerUsdMicros: 1_000_000
      })
    ).toEqual({
      rateMicros: 1_000_000n,
      rateText: "1",
      tone: "standard"
    });

    expect(
      resolveOfficialAgentPricingRate({
        cnyPerUsd: "7.2",
        cnyPerUsdMicros: 7_200_000
      })
    ).toEqual({
      rateMicros: 7_200_000n,
      rateText: "7.2",
      tone: "standard"
    });

    expect(
      resolveOfficialAgentPricingRate({
        cnyPerUsd: "0.85",
        cnyPerUsdMicros: 0
      })
    ).toEqual({
      rateMicros: 850_000n,
      rateText: "0.85",
      tone: "discount"
    });

    expect(resolveOfficialAgentPricingRate(null)).toBeNull();
    expect(resolveOfficialAgentPricingRate(undefined)).toBeNull();
    expect(
      resolveOfficialAgentPricingRate({
        cnyPerUsd: "0",
        cnyPerUsdMicros: 0
      })
    ).toBeNull();
    expect(
      resolveOfficialAgentPricingRate({
        cnyPerUsd: "invalid",
        cnyPerUsdMicros: -5
      })
    ).toBeNull();
  });

  it("builds structured CNY/USD model pricing entries accurately", () => {
    const discountRate = resolveOfficialAgentPricingRate({
      cnyPerUsd: "0.8",
      cnyPerUsdMicros: 800_000
    });

    // Real Gemini 4 Neon pricing at 0.8
    expect(
      buildOfficialAgentModelPricingEntries(
        {
          input: "3",
          output: "15",
          cacheRead: "0.15",
          cacheWrite: "3"
        },
        discountRate
      )
    ).toEqual([
      { kind: "input", officialUsd: "$3", actualCny: "¥2.4" },
      { kind: "output", officialUsd: "$15", actualCny: "¥12" },
      { kind: "cacheRead", officialUsd: "$0.15", actualCny: "¥0.12" },
      { kind: "cacheWrite", officialUsd: "$3", actualCny: "¥2.4" }
    ]);

    // Real Gemini 4 Hydrogen pricing at 0.8
    expect(
      buildOfficialAgentModelPricingEntries(
        {
          input: "1.5",
          output: "7.5",
          cacheRead: "0.075",
          cacheWrite: "1.5"
        },
        discountRate
      )
    ).toEqual([
      { kind: "input", officialUsd: "$1.5", actualCny: "¥1.2" },
      { kind: "output", officialUsd: "$7.5", actualCny: "¥6" },
      { kind: "cacheRead", officialUsd: "$0.075", actualCny: "¥0.06" },
      { kind: "cacheWrite", officialUsd: "$1.5", actualCny: "¥1.2" }
    ]);

    // Non-discounted rate (7.2)
    const standardRate = resolveOfficialAgentPricingRate({
      cnyPerUsd: "7.2",
      cnyPerUsdMicros: 7_200_000
    });
    expect(
      buildOfficialAgentModelPricingEntries(
        {
          input: "3",
          output: "15",
          cacheRead: "0.15",
          cacheWrite: "3"
        },
        standardRate
      )
    ).toEqual([
      { kind: "input", officialUsd: "$3", actualCny: "¥21.6" },
      { kind: "output", officialUsd: "$15", actualCny: "¥108" },
      { kind: "cacheRead", officialUsd: "$0.15", actualCny: "¥1.08" },
      { kind: "cacheWrite", officialUsd: "$3", actualCny: "¥21.6" }
    ]);

    // Missing rate falls back to official USD only
    expect(
      buildOfficialAgentModelPricingEntries(
        {
          input: "3.00",
          output: "15.0",
          cacheRead: "0.150",
          cacheWrite: "3"
        },
        null
      )
    ).toEqual([
      { kind: "input", officialUsd: "$3", actualCny: null },
      { kind: "output", officialUsd: "$15", actualCny: null },
      { kind: "cacheRead", officialUsd: "$0.15", actualCny: null },
      { kind: "cacheWrite", officialUsd: "$3", actualCny: null }
    ]);

    // Zero and malformed USD strings
    expect(
      buildOfficialAgentModelPricingEntries(
        {
          input: "0",
          output: "abc",
          cacheRead: " 0.000 ",
          cacheWrite: " bad "
        },
        discountRate
      )
    ).toEqual([
      { kind: "input", officialUsd: "$0", actualCny: "¥0" },
      { kind: "output", officialUsd: "$abc", actualCny: null },
      { kind: "cacheRead", officialUsd: "$0", actualCny: "¥0" },
      { kind: "cacheWrite", officialUsd: "$bad", actualCny: null }
    ]);

    expect(
      buildOfficialAgentModelPricingEntries(null, discountRate)
    ).toBeNull();
    expect(
      buildOfficialAgentModelPricingEntries(undefined, discountRate)
    ).toBeNull();
  });
});

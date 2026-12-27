import { describe, expect, it } from "vitest";
import {
  formatCnyAmount,
  formatModelTokenPrices,
  formatStorageBytes,
  formatUsdAmount,
  previewCnyToUsd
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
});

describe("formatModelTokenPrices", () => {
  const policy = { cnyPerUsd: "7.2", cnyPerUsdMicros: 7_200_000 };
  const site = { cny: { input: 1, output: 21.6 } };
  const agent = { usd: { input: "3.000000", output: "15.0" } };

  it("keeps native prices without a rate and converts both directions by UI language", () => {
    expect(formatModelTokenPrices(site, "zh-CN")).toEqual({
      input: "¥1",
      output: "¥21.6"
    });
    expect(formatModelTokenPrices(agent, "en-US")).toEqual({
      input: "$3",
      output: "$15"
    });
    expect(formatModelTokenPrices(site, "en-US", policy)).toEqual({
      input: "$0.139",
      output: "$3"
    });
    expect(formatModelTokenPrices(agent, "zh-CN", policy)).toEqual({
      input: "¥21.6",
      output: "¥108"
    });
    expect(
      formatModelTokenPrices(agent, "zh-CN", {
        cnyPerUsd: "0.8",
        cnyPerUsdMicros: 0
      })
    ).toEqual({ input: "¥2.4", output: "¥12" });
  });

  it("uses the catalog snapshot even before a site key has been added", () => {
    const model = {
      cny: { input: 6.35, output: 12.7, cnyPerUsdMicros: 6_350_000 }
    };
    const expected = { input: "$1", output: "$2" };
    expect(formatModelTokenPrices(model, "en-US")).toEqual(expected);
    expect(formatModelTokenPrices(model, "en-US", policy)).toEqual(expected);
  });

  it("distinguishes free, tiny, missing, and invalid rates without guessing a currency", () => {
    expect(formatModelTokenPrices({ cny: {} }, "zh-CN")).toBeNull();
    expect(formatModelTokenPrices({ cny: { output: 0 } }, "en-US")).toEqual({
      input: "—",
      output: "$0"
    });
    expect(
      formatModelTokenPrices(
        { usd: { input: "bad", output: "0" } },
        "zh-CN",
        policy
      )
    ).toEqual({ input: "—", output: "¥0" });
    expect(
      formatModelTokenPrices(
        { cny: { input: 0.000001, output: 0.00001 } },
        "en-US",
        policy
      )
    ).toEqual({ input: "<$0.000001", output: "$0.000001" });
    expect(formatModelTokenPrices(site, "en-US", null)).toEqual({
      input: "—",
      output: "—"
    });
    expect(
      formatModelTokenPrices(agent, "zh-CN", {
        cnyPerUsd: "invalid",
        cnyPerUsdMicros: -1
      })
    ).toEqual({ input: "—", output: "—" });
  });
});

import { describe, expect, it } from "vitest";
import { resetCountdown, tightestQuotaBucket } from "./antigravityQuota";

describe("antigravity quota helpers", () => {
  it("picks the bucket with the least remaining quota across groups", () => {
    const bucket = tightestQuotaBucket([
      {
        name: "Gemini Models",
        buckets: [
          { id: "g-week", name: "Weekly", remainingFraction: 0.98 },
          { id: "g-5h", name: "5h", remainingFraction: 0.94 }
        ]
      },
      {
        name: "Claude and GPT models",
        buckets: [{ id: "c-week", name: "Weekly", remainingFraction: 1 }]
      }
    ]);
    expect(bucket?.id).toBe("g-5h");
    expect(tightestQuotaBucket([])).toBeUndefined();
  });

  it("counts down to a reset time in days, hours and minutes", () => {
    const now = Date.parse("2026-12-13T00:00:00.000Z");
    expect(resetCountdown("2026-12-19T22:00:00.000Z", now)).toEqual({
      days: 6,
      hours: 22,
      minutes: 0
    });
    expect(resetCountdown("2026-12-13T03:47:30.000Z", now)).toEqual({
      days: 0,
      hours: 3,
      minutes: 48
    });
    expect(resetCountdown("2026-12-12T23:00:00.000Z", now)).toBeUndefined();
    expect(resetCountdown("not a date", now)).toBeUndefined();
  });
});

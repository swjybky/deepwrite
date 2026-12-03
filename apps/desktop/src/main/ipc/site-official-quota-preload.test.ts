import { describe, expect, it, vi } from "vitest";
import {
  CommandEnvelopeSchema,
  SiteOfficialQuotaMergeResultSchema
} from "@deepwrite/contracts";
import { mergeSiteOfficialQuota } from "../../preload/site-official-models-api";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("electron", () => ({ ipcRenderer: { invoke } }));
const input = {
  sourceKey: "source_test_only_invalid",
  targetRevision: "10000000-0000-4000-8000-000000000001"
};
const result = {
  transferred: "3.123456",
  sourceRevoked: true,
  quota: {
    queriedAt: "2026-09-09T00:00:00Z",
    remaining: 3.123456,
    used: 10,
    total: 13.123456,
    unlimited: false,
    targetRevision: input.targetRevision
  }
};

describe("quota merge preload and Main contract boundary", () => {
  it("routes merge command cleanly and strips unknown response fields at the Main schema", async () => {
    invoke.mockImplementationOnce(async (_channel, raw) => {
      const command = CommandEnvelopeSchema.parse(raw);
      expect(command.type).toBe("models.mergeSiteOfficialQuota");
      expect(command.payload).toEqual(input);
      return {
        status: "accepted",
        requestId: command.id,
        payload: SiteOfficialQuotaMergeResultSchema.parse({
          ...result,
          source_key: input.sourceKey
        })
      };
    });
    expect(await mergeSiteOfficialQuota(input)).toEqual(result);
  });

  it("rejects invalid source or target confirmation at the Main boundary", async () => {
    invoke.mockImplementation(async (_channel, command) => ({
      status: "accepted",
      requestId: command.id,
      payload: result
    }));
    await mergeSiteOfficialQuota({ ...input, sourceKey: " " });
    expect(
      CommandEnvelopeSchema.safeParse(invoke.mock.lastCall?.[1]).success
    ).toBe(false);
    await mergeSiteOfficialQuota({ ...input, targetRevision: "invalid" });
    expect(
      CommandEnvelopeSchema.safeParse(invoke.mock.lastCall?.[1]).success
    ).toBe(false);
  });

  it("rejects malformed accepted responses at the Main contract schema", () => {
    expect(
      SiteOfficialQuotaMergeResultSchema.safeParse({
        ...result,
        sourceRevoked: false
      }).success
    ).toBe(false);
  });
});

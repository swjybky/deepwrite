import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { describe, expect, it } from "vitest";
import type { WriteApprovalItem } from "../composables/agent-conversation/write-approval";
import WriteApprovalBar from "./WriteApprovalBar.vue";

const waiting = (id: string) =>
  ({
    state: "waiting",
    review: { runId: "run", proposalId: id, reviewable: true }
  }) as WriteApprovalItem;

const render = (items: WriteApprovalItem[], submitFailed = false) =>
  renderToString(
    createSSRApp({
      render: () =>
        h(WriteApprovalBar, { items, submitting: false, submitFailed })
    })
  );

describe("write approval bar", () => {
  it("leaves a single change to its own card", async () => {
    expect(await render([waiting("one")])).not.toContain("<button");
  });

  it("offers one decision for several changes", async () => {
    const html = await render([waiting("one"), waiting("two")]);
    expect(html).toContain("还有 2 项修改等你审批");
    expect(html).toContain("全部接受");
    expect(html).toContain("全部拒绝");
  });

  it("lets the user resume when the outcome could not be delivered", async () => {
    const html = await render([], true);
    expect(html).toContain("继续运行");
    expect(html).not.toContain("全部接受");
  });
});

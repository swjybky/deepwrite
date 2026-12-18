import { describe, expect, it } from "vitest";
import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import { setAppLanguage } from "../i18n";
import BookActionMenu from "./BookActionMenu.vue";

function bookMenu(props: { unavailable?: boolean; pinned?: boolean } = {}) {
  return renderToString(createSSRApp(BookActionMenu, props));
}

function labels(html: string) {
  return Array.from(
    html.matchAll(/<span[^>]*>([^<]+)<\/span>/gu),
    ([, label]) => label
  );
}

describe("TreeNodeItem actions", () => {
  it("renders the shared book menu in order with a neutral Remove and a danger Delete", async () => {
    const html = await bookMenu();
    expect(labels(html)).toEqual([
      "置顶",
      "管理",
      "复制",
      "绑定",
      "导出",
      "移除",
      "删除"
    ]);
    expect(html.match(/role="separator"/gu)).toHaveLength(1);
    const dangerButtons = [
      ...html.matchAll(/<button[^>]*is-danger[^>]*>[\s\S]*?<\/button>/gu)
    ];
    expect(dangerButtons.flatMap(([button]) => labels(button))).toEqual([
      "删除"
    ]);
    expect(labels(await bookMenu({ pinned: true }))[0]).toBe("取消置顶");
  });

  it("inserts mapping shortcuts between export and remove only when enabled", async () => {
    const render = (enabled?: boolean) =>
      renderToString(
        createSSRApp(BookActionMenu, {
          directoryEnabled: true,
          mapping: enabled === undefined ? undefined : { enabled }
        })
      );
    expect(await render()).toContain("开启虚拟目录映射");
    expect(await render(false)).toContain("恢复虚拟目录映射");
    const mapped = await render(true);
    const labels = [
      "导出",
      "打开虚拟目录",
      "预览目录结构",
      "复制 Gemini 提示词",
      "停止虚拟目录映射",
      "移除"
    ];
    const positions = labels.map((label) => mapped.indexOf(label));
    expect(positions).not.toContain(-1);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(await bookMenu()).not.toContain("虚拟目录");
  });

  it("keeps only Remove for unavailable books in both locales", async () => {
    expect(labels(await bookMenu({ unavailable: true, pinned: true }))).toEqual(
      ["移除"]
    );
    try {
      setAppLanguage("en-US", "en-US");
      expect(labels(await bookMenu())).toEqual([
        "Pin",
        "Manage",
        "Duplicate",
        "Bindings",
        "Export",
        "Remove",
        "Delete"
      ]);
      expect(labels(await bookMenu({ unavailable: true }))).toEqual(["Remove"]);
    } finally {
      setAppLanguage("zh-CN", "zh-CN");
    }
  });
});

import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { describe, expect, it } from "vitest";
import EditorTextTools from "./EditorTextTools.vue";
import { t } from "../i18n";

async function renderTools(options: {
  floatVisible?: boolean;
  floatActive?: boolean;
  floatDisabled?: boolean;
  visibilityFloat?: boolean;
}) {
  return renderToString(
    createSSRApp({
      render: () =>
        h(EditorTextTools, {
          canUndo: false,
          canRedo: false,
          disabled: false,
          findPanelOpen: false,
          findPanelMode: "find",
          formatVisible: true,
          versionVisible: true,
          ...(options.floatVisible === undefined
            ? {}
            : { floatVisible: options.floatVisible }),
          ...(options.floatActive === undefined
            ? {}
            : { floatActive: options.floatActive }),
          ...(options.floatDisabled === undefined
            ? {}
            : { floatDisabled: options.floatDisabled }),
          ...(options.visibilityFloat === undefined
            ? {}
            : { visibility: { float: options.visibilityFloat } })
        })
    })
  );
}

describe("editor float toolbar button", () => {
  it("renders float button after format with active and disabled states", async () => {
    const html = await renderTools({
      floatVisible: true,
      floatActive: true,
      floatDisabled: false
    });
    const label = t("components.editorTextTools.floatDocument");
    const formatIndex = html.indexOf(
      `aria-label="${t("components.editorTextTools.formatManuscript")}"`
    );
    const floatIndex = html.indexOf(`aria-label="${label}"`);
    expect(floatIndex).toBeGreaterThan(formatIndex);

    const buttonTag = html.slice(
      html.lastIndexOf("<button", floatIndex),
      html.indexOf(">", floatIndex)
    );
    expect(buttonTag).toContain("is-active");
    expect(buttonTag).toContain('aria-pressed="true"');
    expect(buttonTag).toContain(
      `title="${t("components.editorTextTools.focusFloatingDocument")}"`
    );
    expect(buttonTag).not.toContain("disabled");
  });

  it("hides float button when floatVisible is false or toolbar visibility disables float", async () => {
    const label = `aria-label="${t("components.editorTextTools.floatDocument")}"`;
    expect(await renderTools({ floatVisible: false })).not.toContain(label);
    expect(
      await renderTools({ floatVisible: true, visibilityFloat: false })
    ).not.toContain(label);
  });

  it("marks float button disabled when floatDisabled is true", async () => {
    const html = await renderTools({
      floatVisible: true,
      floatActive: false,
      floatDisabled: true
    });
    const labelIndex = html.indexOf(
      `aria-label="${t("components.editorTextTools.floatDocument")}"`
    );
    const buttonTag = html.slice(
      html.lastIndexOf("<button", labelIndex),
      html.indexOf(">", labelIndex)
    );
    expect(buttonTag).toContain("disabled");
    expect(buttonTag).toContain('aria-pressed="false"');
    expect(buttonTag).toContain(
      `title="${t("components.editorTextTools.floatCurrentDocument")}"`
    );
  });
});

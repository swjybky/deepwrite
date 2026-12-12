import { StringEnum } from "./string-enum";
import { Type } from "typebox";

export const REPLACE_ALL_OVERWRITE_MODE = "replace_all";

export function overwriteModeParameter(description: string) {
  return Type.Optional(
    StringEnum([REPLACE_ALL_OVERWRITE_MODE], { description })
  );
}

export const WRITING_DRAFT_SECTION_RENAME_GUIDANCE =
  '只改小节或剧集名称时，使用 edit({"kind":"draft_section","id":"<稳定小节 id>","meta":{"title":"新标题"}})。id 必须来自作品目录或工具返回值；无需 document，也不要传 content 或 replacements。';

export const WRITING_DRAFT_SECTION_RENAME_GUIDANCE_EN =
  'To rename a section or episode only, call edit({"kind":"draft_section","id":"<stable section id>","meta":{"title":"New title"}}). The id must come from the work directory or a tool result; no document is needed, and do not pass content or replacements.';

export const WRITING_EDIT_CONTENT_GUIDANCE =
  "按修改范围选择参数：新写空白章节或重写超过 40% 篇幅时使用整篇写入（空白目标直接传 content；覆盖已有非空正文须先 read 完整读取并在同一次 edit 中传入 content=完整正文、overwrite_mode=replace_all）；局部润色、修错字、调整段落衔接或微调对话时优先使用 replacements 局部补丁（original_text 必须是完整读取后唯一匹配的原文，new_text 是替换后的文本，可附可选 reason 说明）。建议提供 summary，省略时系统生成改动说明。content 会替换目标全文，不能只传改动段落；content 传入空字符串表示清空目标正文，保留对象，清空非空正文同样需要完整读取和覆盖模式。";

export const WRITING_EDIT_OVERWRITE_DESCRIPTION =
  "仅与 content 配合：目标已有非空正文，且用户明确要求对该目标全文重制、重写、替换或清空时，必须显式传 replace_all，并先用 read 完整读取目标。用户已经明确上述要求且目标范围清楚时，无需为此参数重复询问；仅要求局部修改时使用 replacements，不要整篇覆盖。目标为空或使用 replacements、meta 时省略。";

export const WRITING_EDIT_CONTENT_DESCRIPTION =
  '目标对象自身重制后的完整正式正文，不是局部补丁。content 会替换目标全文；content="" 表示清空目标正文，保留对象。对已有非空正文进行内容重制、整篇重写或清空时，先完整 read，再同时传入 overwrite_mode=replace_all；局部修改使用 replacements。不得混入标题、相邻章节、分析过程、操作说明或聊天回复。';

export const WRITING_EDIT_OVERWRITE_RECOVERY =
  "未修改：目标已有正文，整篇覆盖需设置 overwrite_mode=replace_all。未生成修改提案。若用户已明确要求对该目标全文进行内容重制、整篇重写或清空，请先确保已用 read 完整读取，再用完整 content 和 overwrite_mode=replace_all 重新调用 edit，无需为覆盖参数重复询问。若只需局部修改，请改用 replacements；目标或重写范围不明确时先询问用户。";

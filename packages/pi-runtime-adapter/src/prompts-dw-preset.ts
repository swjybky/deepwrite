import type { AgentRunInput } from "./runtime-types";
import { DW_REF_PREFIX } from "./subagent-dw-preset-world";

const SECTION = {
  "zh-CN": [
    "【DW 预设成员使用说明】",
    "团队里带［DW 预设］标记的成员是“掌世者”：",
    `- 它看不到作品、素材和对话，只看得到你在 spawn_subagent 的 world 里交给它的世界包，以及 task 里的需求。`,
    `- 世界包每次调用时实时组织：从作品当前的设定、人物、剧情和正文里取，不沿用以前交过的世界包。世界包要精：只挑本次推演涉及的规则、人物、条目和当前进度。需要原文的地方用引用（${DW_REF_PREFIX}文档标题或素材名，如 ${DW_REF_PREFIX}人物设计，按需截取开头或末尾可加 #head=字数 或 #tail=字数），不要转述原文；不要塞入大段拆解分析。`,
    "- task 只写本次要交付什么、篇幅，以及必须遵守的硬约束（例如不能揭示的信息）。不要写分条的剧情规划、场面安排、人物该怎么表现或结尾怎么收：这些是掌世者推演的内容。",
    "- 按任务选搭配（mode），必要时用 variants 临时替换某组部件的版本。",
    "- 拿到结果后：【交付】按原有流程使用，写入正文仍然走 proposal。交付原样使用：篇幅或内容不合适时，在 task 里讲清篇幅要求后重新调用，或告诉用户；不要自行压缩、删改、润色后再写入。"
  ],
  "en-US": [
    "[Using DW preset members]",
    'Team members marked [DW preset] are "world keepers":',
    "- They cannot see the work, the materials or this conversation; they only see the world pack you pass in the `world` argument of spawn_subagent, plus the request in `task`.",
    `- Build the world pack fresh for every call from the work's current settings, characters, plot and text; do not reuse an earlier world pack. Keep it lean: pick only the rules, characters, entries and current situation this deduction touches. Use references (${DW_REF_PREFIX}document title or material name, such as ${DW_REF_PREFIX}Character Design; append #head=N or #tail=N to take only the first or last N characters) where the original text matters instead of paraphrasing it; do not paste long breakdowns.`,
    "- Write in `task` only what to deliver, the length, and the hard constraints that must hold (for example information that must not be revealed). Do not write itemized plot plans, scene arrangements, how characters should behave, or how to end: that is what the world keeper deduces.",
    "- Choose the mode that fits the task, and swap a component group's version with `variants` when needed.",
    "- With the result: use the [Delivery] through the usual flow (writing into the work still goes through a proposal). Use it as delivered: if the length or content is off, call again with the length requirement stated clearly in `task`, or tell the user; do not compress, cut or polish it yourself before writing it in."
  ]
} as const;

export function dwPresetParentPrompt(
  input: Pick<AgentRunInput, "subagentDefinitions" | "promptLocale">,
  toolNames: readonly string[]
): string {
  const available =
    toolNames.includes("spawn_subagent") &&
    input.subagentDefinitions?.some(
      (definition) => definition.enabled && definition.dwPreset
    );
  return available
    ? SECTION[input.promptLocale === "en-US" ? "en-US" : "zh-CN"].join("\n")
    : "";
}

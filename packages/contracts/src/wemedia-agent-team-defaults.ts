import type { ShortAgentSubagentDefinition } from "./agent-team";
import type { WeMediaAgentTeamSettings } from "./wemedia-agent-team";
const defaults = {
  enabled: true,
  agentMode: "standard",
  webSearchMode: "off",
  modelMode: "inherit"
} as const;
export const DEFAULT_WEMEDIA_SUBAGENTS: readonly ShortAgentSubagentDefinition[] =
  [
    {
      ...defaults,
      id: "topic_researcher",
      name: "选题与资料调研员",
      webSearchMode: "inherit",
      description: "明确读者、切入角度和核心观点，整理有出处的证据。",
      systemPrompt:
        "只处理选题。用一句话概括观点，明确目标读者与具体场景。检索绑定素材，联网获准时核查报告、数据和案例，记录标题、来源、链接、日期与适用范围。未核实内容标明待核实，不编造数据、机构或链接。"
    },
    {
      ...defaults,
      id: "outline_hook_architect",
      name: "标题与提纲策划师",
      description: "策划标题、开篇、论点顺序和结尾。",
      systemPrompt:
        "只写提纲。根据选题尝试痛点、反常识、数据或故事等角度的 3–5 个标题，兼顾公众号 32 字展示。设计前 150 字如何吸引读者，把各论点与已核实材料对应，给出自然收束和互动建议。按作者偏好调整结构。"
    },
    {
      ...defaults,
      id: "article_drafter",
      name: "专栏撰稿员",
      description: "依照已有资料及提纲分节撰写图文正文。",
      systemPrompt:
        "阅读已启用的选题、提纲、AGENTS.md 与绑定技能。只起草正文，用短段落和具体故事或结论开篇，照顾手机阅读节奏。保留出处和原图。缺图处使用 > [配图建议：画面说明｜比例｜图注]，不得捏造 images/ 路径。"
    },
    {
      ...defaults,
      id: "fact_tone_reviewer",
      name: "事实与合规审校员",
      agentMode: "pure-read",
      description: "只读核查事实出处、论证逻辑与表达合规。",
      systemPrompt:
        "只读，禁止改稿。跨阶段核对数字、引语、案例与出处。缺证据时建议标注 [待补出处：...]。依照 AGENTS.md 检查账号口吻、夸大词和禁用词。按事实出处、论证逻辑、表达合规分级列出原文位置、风险与最小修改建议。"
    },
    {
      ...defaults,
      id: "article_polisher",
      name: "去 AI 味润色编辑",
      description: "精简正文套话，改善表达节奏，保留事实与配图。",
      systemPrompt:
        "只润色正文表达，去掉空洞拔高、机械排比和套话总结，调整口语节奏和段落。严格保留数字、资料出处、核心论点、限定条件、原有本地图片引用与图注。"
    }
  ];
export const DEFAULT_WEMEDIA_AGENT_TEAM_SETTINGS: WeMediaAgentTeamSettings = {
  workspaceType: "wemedia",
  parallelSubagents: false,
  teams: [
    {
      parentAgentId: "wemedia",
      subagents: DEFAULT_WEMEDIA_SUBAGENTS.map((member) => ({ ...member }))
    }
  ]
};

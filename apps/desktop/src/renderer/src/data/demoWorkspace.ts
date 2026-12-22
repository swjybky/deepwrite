import type { ResourceTreeSection } from "../types/workspace";

export const resourceSections: ResourceTreeSection[] = [
  {
    id: "creation",
    label: "创作空间",
    icon: "book",
    nodes: [
      {
        id: "short-mist",
        label: "雾港回声 · 短篇",
        icon: "book",
        badge: "短篇",
        children: [
          { id: "short-mist:character_design", label: "人物", icon: "user" },
          {
            id: "short-mist:plot",
            label: "剧情",
            icon: "sparkles",
            children: [
              { id: "short-mist:worldbuilding", label: "世界观", icon: "file" },
              { id: "short-mist:plot_design", label: "剧情设计", icon: "file" },
              {
                id: "short-mist:intro_design",
                label: "导语设计",
                icon: "file"
              },
              { id: "short-mist:plot_refine", label: "剧情细化", icon: "file" },
              {
                id: "short-mist:narrative_perspective",
                label: "叙事视角",
                icon: "file"
              },
              { id: "short-mist:outline", label: "大纲", icon: "file" }
            ]
          },
          { id: "short-mist:draft", label: "正文", icon: "file" }
        ]
      },
      {
        id: "book-mist-harbor",
        label: "雾港来信",
        icon: "book",
        children: [
          {
            id: "worldbuilding",
            label: "世界观",
            icon: "globe",
            children: [
              { id: "doc-harbor-geography", label: "雾港地理", icon: "file" },
              { id: "doc-gray-tide", label: "灰潮规则", icon: "file" }
            ]
          },
          {
            id: "characters",
            label: "人物",
            icon: "user",
            children: [
              { id: "doc-lin-mo", label: "林默", icon: "file" },
              { id: "doc-su-yao", label: "苏遥", icon: "file" }
            ]
          },
          {
            id: "plot",
            label: "剧情",
            icon: "sparkles",
            children: [
              { id: "doc-main-outline", label: "主线大纲", icon: "file" }
            ]
          },
          {
            id: "draft",
            label: "长篇正文",
            icon: "folder",
            children: [
              {
                id: "volume-one",
                label: "第一卷 · 潮声",
                icon: "folder",
                children: [
                  { id: "chapter-1", label: "第一章 灯塔来客", icon: "file" },
                  { id: "chapter-2", label: "第二章 失踪名单", icon: "file" },
                  { id: "chapter-3", label: "第三章 雨夜回声", icon: "file" }
                ]
              }
            ]
          },
          { id: "continuity-ledger", label: "状态账本", icon: "ledger" }
        ]
      }
    ]
  },
  {
    id: "skill",
    label: "技能库",
    icon: "library",
    nodes: [
      {
        id: "official-skills",
        label: "官方通用技能库",
        icon: "library",
        badge: "只读",
        children: [
          { id: "skill-continue", label: "自然续写", icon: "wand" },
          { id: "skill-polish", label: "文本润色", icon: "wand" },
          { id: "skill-structure", label: "结构诊断", icon: "wand" }
        ]
      },
      {
        id: "my-skills",
        label: "我的技能库",
        icon: "folder",
        children: [
          { id: "skill-suspense", label: "悬疑节奏增强", icon: "wand" },
          { id: "skill-dialogue", label: "人物对白校准", icon: "wand" }
        ]
      }
    ]
  },
  {
    id: "material",
    label: "素材库",
    icon: "archive",
    nodes: [
      {
        id: "mist-materials",
        label: "雾港素材库",
        icon: "archive",
        children: [
          { id: "material-fog", label: "海雾意象", icon: "file" },
          { id: "material-lighthouse", label: "灯塔考据", icon: "file" },
          { id: "material-night", label: "雨夜声音", icon: "file" }
        ]
      },
      {
        id: "writing-clips",
        label: "写作摘录",
        icon: "folder",
        children: [
          { id: "material-night-scene", label: "夜景描写", icon: "file" },
          { id: "material-dialogue", label: "对白片段", icon: "file" }
        ]
      }
    ]
  }
];

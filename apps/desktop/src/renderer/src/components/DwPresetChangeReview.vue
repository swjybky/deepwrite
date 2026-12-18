<script setup lang="ts">
import { computed } from "vue";
import type {
  DwPresetChangeReview,
  DwPresetDialogueTurn,
  DwPresetGroup,
  DwPresetWorldInput
} from "@deepwrite/contracts/renderer";
import { createScopedTranslator } from "../i18n";
import { buildAgentTextDiff } from "../utils/agentTextDiff";
import AgentEditProposalDiff from "./AgentEditProposalDiff.vue";

const t = createScopedTranslator("components.agentUserInputCard");
type MessageKey = Parameters<typeof t>[0];

const props = defineProps<{
  review: DwPresetChangeReview;
  requestId: string;
}>();

interface FieldRow {
  label: string;
  previous: string;
  next: string;
}

interface TextDiffBlock {
  proposal: {
    id: string;
    hunks: ReturnType<typeof buildAgentTextDiff>["hunks"];
    truncated: boolean;
  };
  previous: string;
  next: string;
}

const INPUT_LABELS: Record<DwPresetWorldInput, MessageKey> = {
  rules: "presetInputRules",
  characters: "presetInputCharacters",
  entries: "presetInputEntries",
  state: "presetInputState",
  previous: "presetInputPrevious"
};

const SAMPLE_FIELDS: readonly [
  "rules" | "characters" | "entries" | "state" | "previous" | "task",
  MessageKey
][] = [
  ["rules", "presetInputRules"],
  ["characters", "presetInputCharacters"],
  ["entries", "presetInputEntries"],
  ["state", "presetInputState"],
  ["previous", "presetInputPrevious"],
  ["task", "presetInputTask"]
];

function diffBlock(
  id: string,
  previous: string,
  next: string
): TextDiffBlock | undefined {
  if (previous === next) return undefined;
  return {
    proposal: {
      id: `${props.requestId}:${id}`,
      ...buildAgentTextDiff(previous, next)
    },
    previous,
    next
  };
}

function formatInputs(inputs: readonly DwPresetWorldInput[]): string {
  return inputs.length
    ? inputs.map((item) => t(INPUT_LABELS[item])).join(" · ")
    : t("presetEmptyValue");
}

function formatDialogue(turns: readonly DwPresetDialogueTurn[]): string {
  return turns
    .map(
      (turn) =>
        `${t(turn.speaker === "persona" ? "presetSpeakerPersona" : "presetSpeakerUser")}: ${turn.text}`
    )
    .join("\n");
}

function resolveVariantLabel(
  groups: readonly DwPresetGroup[],
  groupId: string,
  variantId: string | null | undefined
): string {
  if (!variantId) return t("presetSelectionNone");
  const group = groups.find((item) => item.id === groupId);
  return (
    group?.variants.find((item) => item.id === variantId)?.name ?? variantId
  );
}

function orderedUnionIds<T extends { id: string }>(
  before: readonly T[],
  after: readonly T[]
): string[] {
  const afterIds = new Set(after.map((item) => item.id));
  return [
    ...after.map((item) => item.id),
    ...before.filter((item) => !afterIds.has(item.id)).map((item) => item.id)
  ];
}

const infoRows = computed<FieldRow[]>(() => {
  const { before, after } = props.review;
  const rows: FieldRow[] = [];
  if (before.name !== after.name) {
    rows.push({
      label: t("fieldName"),
      previous: before.name,
      next: after.name
    });
  }
  if (before.description !== after.description) {
    rows.push({
      label: t("fieldDescription"),
      previous: before.description || t("presetEmptyValue"),
      next: after.description || t("presetEmptyValue")
    });
  }
  return rows;
});

const personaChange = computed(() => {
  const { before, after } = props.review;
  const prev = before.persona;
  const next = after.persona;
  const rows: FieldRow[] =
    prev.name !== next.name
      ? [{ label: t("fieldName"), previous: prev.name, next: next.name }]
      : [];
  const prompt = diffBlock("persona-prompt", prev.prompt, next.prompt);
  const dialogue =
    JSON.stringify(prev.dialogue) !== JSON.stringify(next.dialogue)
      ? diffBlock(
          "persona-dialogue",
          formatDialogue(prev.dialogue),
          formatDialogue(next.dialogue)
        )
      : undefined;
  if (!rows.length && !prompt && !dialogue) return undefined;
  return { rows, prompt, dialogue };
});

const groupChanges = computed(() => {
  const { before, after } = props.review;
  const beforeMap = new Map(before.groups.map((group) => [group.id, group]));
  const afterMap = new Map(after.groups.map((group) => [group.id, group]));
  const beforeOrder = new Map(
    before.groups.map((group, index) => [group.id, index])
  );
  const afterOrder = new Map(
    after.groups.map((group, index) => [group.id, index])
  );
  const commonBefore = before.groups
    .filter((group) => afterMap.has(group.id))
    .map((group) => group.id);
  const commonAfter = after.groups
    .filter((group) => beforeMap.has(group.id))
    .map((group) => group.id);
  const movedIds = new Set(
    commonBefore.filter((id, index) => commonAfter[index] !== id)
  );

  return orderedUnionIds(before.groups, after.groups).flatMap((groupId) => {
    const bg = beforeMap.get(groupId);
    const ag = afterMap.get(groupId);
    const kind: MessageKey = !bg
      ? "presetGroupAdded"
      : !ag
        ? "presetGroupRemoved"
        : "presetGroupUpdated";
    const rows: FieldRow[] = [];
    if (bg && ag) {
      if (bg.name !== ag.name) {
        rows.push({ label: t("fieldName"), previous: bg.name, next: ag.name });
      }
      if (movedIds.has(groupId)) {
        rows.push({
          label: t("presetGroupOrder"),
          previous: String(beforeOrder.get(groupId)! + 1),
          next: String(afterOrder.get(groupId)! + 1)
        });
      }
    }

    const bVariants = new Map(
      (bg?.variants ?? []).map((item) => [item.id, item])
    );
    const aVariants = new Map(
      (ag?.variants ?? []).map((item) => [item.id, item])
    );
    const variants = orderedUnionIds(
      bg?.variants ?? [],
      ag?.variants ?? []
    ).flatMap((variantId) => {
      const bv = bVariants.get(variantId);
      const av = aVariants.get(variantId);
      if (bv && av && bv.name === av.name && bv.content === av.content) {
        return [];
      }
      const variantKind: MessageKey = !bv
        ? "presetVariantAdded"
        : !av
          ? "presetVariantRemoved"
          : "presetVariantUpdated";
      const variantRows: FieldRow[] =
        bv && av && bv.name !== av.name
          ? [{ label: t("fieldName"), previous: bv.name, next: av.name }]
          : [];
      const content = diffBlock(
        `group:${groupId}:variant:${variantId}`,
        bv?.content ?? "",
        av?.content ?? ""
      );
      return [
        {
          key: `${groupId}:${variantId}`,
          kind: variantKind,
          name: (av ?? bv)!.name,
          rows: variantRows,
          content
        }
      ];
    });

    if (bg && ag && !rows.length && !variants.length) return [];
    return [
      {
        key: groupId,
        kind,
        name: (ag ?? bg)!.name,
        rows,
        variants
      }
    ];
  });
});

const modeChanges = computed(() => {
  const { before, after } = props.review;
  const beforeMap = new Map(before.modes.map((mode) => [mode.id, mode]));
  const afterMap = new Map(after.modes.map((mode) => [mode.id, mode]));
  const groupIds = orderedUnionIds(before.groups, after.groups);

  return orderedUnionIds(before.modes, after.modes).flatMap((modeId) => {
    const bm = beforeMap.get(modeId);
    const am = afterMap.get(modeId);
    if (bm && am && JSON.stringify(bm) === JSON.stringify(am)) return [];
    const kind: MessageKey = !bm
      ? "presetModeAdded"
      : !am
        ? "presetModeRemoved"
        : "presetModeUpdated";
    const rows: FieldRow[] = [];
    if (bm && am && bm.name !== am.name) {
      rows.push({ label: t("fieldName"), previous: bm.name, next: am.name });
    }
    const reqChanged = !bm
      ? am!.requiredInputs.length > 0
      : !am
        ? bm.requiredInputs.length > 0
        : JSON.stringify(bm.requiredInputs) !==
          JSON.stringify(am.requiredInputs);
    if (reqChanged) {
      rows.push({
        label: t("presetRequiredInputs"),
        previous: bm ? formatInputs(bm.requiredInputs) : "",
        next: am ? formatInputs(am.requiredInputs) : ""
      });
    }

    const selectionKeys = [
      ...new Set([
        ...groupIds,
        ...Object.keys(bm?.selection ?? {}),
        ...Object.keys(am?.selection ?? {})
      ])
    ];
    for (const groupId of selectionKeys) {
      const prevId = bm?.selection[groupId] ?? null;
      const nextId = am?.selection[groupId] ?? null;
      const changed =
        bm && am ? prevId !== nextId : !bm ? nextId !== null : prevId !== null;
      if (!changed) continue;
      const groupName =
        after.groups.find((g) => g.id === groupId)?.name ??
        before.groups.find((g) => g.id === groupId)?.name ??
        groupId;
      rows.push({
        label: groupName,
        previous: bm ? resolveVariantLabel(before.groups, groupId, prevId) : "",
        next: am ? resolveVariantLabel(after.groups, groupId, nextId) : ""
      });
    }

    const instruction = diffBlock(
      `mode:${modeId}:instruction`,
      bm?.instruction ?? "",
      am?.instruction ?? ""
    );

    return [
      {
        key: modeId,
        kind,
        name: (am ?? bm)!.name,
        rows,
        instruction
      }
    ];
  });
});

const sampleChanges = computed(() => {
  const { before, after } = props.review;
  const beforeMap = new Map(
    before.samples.map((sample) => [sample.name, sample])
  );
  const afterMap = new Map(
    after.samples.map((sample) => [sample.name, sample])
  );
  const afterNames = new Set(after.samples.map((sample) => sample.name));
  const names = [
    ...after.samples.map((sample) => sample.name),
    ...before.samples
      .filter((sample) => !afterNames.has(sample.name))
      .map((sample) => sample.name)
  ];

  return names.flatMap((name) => {
    const bs = beforeMap.get(name);
    const as = afterMap.get(name);
    if (bs && as && JSON.stringify(bs) === JSON.stringify(as)) return [];
    const kind: MessageKey = !bs
      ? "presetSampleAdded"
      : !as
        ? "presetSampleRemoved"
        : "presetSampleUpdated";
    const fields = SAMPLE_FIELDS.flatMap(([field, labelKey]) => {
      const diff = diffBlock(
        `sample:${name}:${field}`,
        bs?.[field] ?? "",
        as?.[field] ?? ""
      );
      return diff ? [{ key: field, labelKey, diff }] : [];
    });
    return [{ name, kind, fields }];
  });
});
</script>

<template>
  <section class="preset-change-review" :aria-label="t('reviewDwPresetChange')">
    <p class="prompt-target">
      {{ review.before.name }} · v{{ review.baseVersion }}
    </p>
    <p>{{ review.summary }}</p>

    <article v-if="infoRows.length" class="member-change">
      <p class="prompt-target">{{ t("presetInfoSection") }}</p>
      <dl>
        <template v-for="row in infoRows" :key="row.label">
          <dt>{{ row.label }}</dt>
          <dd>
            <span v-if="row.previous" class="previous">{{ row.previous }}</span>
            <span v-if="row.previous && row.next"> → </span>
            <span>{{ row.next }}</span>
          </dd>
        </template>
      </dl>
    </article>

    <article v-if="personaChange" class="member-change">
      <p class="prompt-target">{{ t("presetPersonaSection") }}</p>
      <dl v-if="personaChange.rows.length">
        <template v-for="row in personaChange.rows" :key="row.label">
          <dt>{{ row.label }}</dt>
          <dd>
            <span v-if="row.previous" class="previous">{{ row.previous }}</span>
            <span v-if="row.previous && row.next"> → </span>
            <span>{{ row.next }}</span>
          </dd>
        </template>
      </dl>
      <template v-if="personaChange.prompt">
        <p class="shared-scope">{{ t("presetPersonaPrompt") }}</p>
        <AgentEditProposalDiff
          :proposal="personaChange.prompt.proposal"
          inline
        />
        <details v-if="personaChange.prompt.previous">
          <summary>{{ t("viewOriginalPrompt") }}</summary>
          <pre>{{ personaChange.prompt.previous }}</pre>
        </details>
        <details v-if="personaChange.prompt.next">
          <summary>{{ t("viewProposedPrompt") }}</summary>
          <pre>{{ personaChange.prompt.next }}</pre>
        </details>
      </template>
      <template v-if="personaChange.dialogue">
        <p class="shared-scope">{{ t("presetDialogueSection") }}</p>
        <AgentEditProposalDiff
          :proposal="personaChange.dialogue.proposal"
          inline
        />
        <details v-if="personaChange.dialogue.previous">
          <summary>{{ t("presetViewOriginalDialogue") }}</summary>
          <pre>{{ personaChange.dialogue.previous }}</pre>
        </details>
        <details v-if="personaChange.dialogue.next">
          <summary>{{ t("presetViewProposedDialogue") }}</summary>
          <pre>{{ personaChange.dialogue.next }}</pre>
        </details>
      </template>
    </article>

    <article
      v-for="group in groupChanges"
      :key="group.key"
      class="member-change"
    >
      <p class="prompt-target">{{ t(group.kind) }} · {{ group.name }}</p>
      <dl v-if="group.rows.length">
        <template v-for="row in group.rows" :key="row.label">
          <dt>{{ row.label }}</dt>
          <dd>
            <span v-if="row.previous" class="previous">{{ row.previous }}</span>
            <span v-if="row.previous && row.next"> → </span>
            <span>{{ row.next }}</span>
          </dd>
        </template>
      </dl>
      <div
        v-for="variant in group.variants"
        :key="variant.key"
        class="variant-change"
      >
        <p class="prompt-target">{{ t(variant.kind) }} · {{ variant.name }}</p>
        <dl v-if="variant.rows.length">
          <template v-for="row in variant.rows" :key="row.label">
            <dt>{{ row.label }}</dt>
            <dd>
              <span v-if="row.previous" class="previous">{{
                row.previous
              }}</span>
              <span v-if="row.previous && row.next"> → </span>
              <span>{{ row.next }}</span>
            </dd>
          </template>
        </dl>
        <template v-if="variant.content">
          <p class="shared-scope">{{ t("presetVariantContent") }}</p>
          <AgentEditProposalDiff :proposal="variant.content.proposal" inline />
          <details v-if="variant.content.previous">
            <summary>{{ t("presetViewOriginalContent") }}</summary>
            <pre>{{ variant.content.previous }}</pre>
          </details>
          <details v-if="variant.content.next">
            <summary>{{ t("presetViewProposedContent") }}</summary>
            <pre>{{ variant.content.next }}</pre>
          </details>
        </template>
      </div>
    </article>

    <article v-for="mode in modeChanges" :key="mode.key" class="member-change">
      <p class="prompt-target">{{ t(mode.kind) }} · {{ mode.name }}</p>
      <dl v-if="mode.rows.length">
        <template v-for="row in mode.rows" :key="row.label">
          <dt>{{ row.label }}</dt>
          <dd>
            <span v-if="row.previous" class="previous">{{ row.previous }}</span>
            <span v-if="row.previous && row.next"> → </span>
            <span>{{ row.next }}</span>
          </dd>
        </template>
      </dl>
      <template v-if="mode.instruction">
        <p class="shared-scope">{{ t("presetModeInstruction") }}</p>
        <AgentEditProposalDiff :proposal="mode.instruction.proposal" inline />
        <details v-if="mode.instruction.previous">
          <summary>{{ t("presetViewOriginalInstruction") }}</summary>
          <pre>{{ mode.instruction.previous }}</pre>
        </details>
        <details v-if="mode.instruction.next">
          <summary>{{ t("presetViewProposedInstruction") }}</summary>
          <pre>{{ mode.instruction.next }}</pre>
        </details>
      </template>
    </article>

    <article
      v-for="sample in sampleChanges"
      :key="sample.name"
      class="member-change"
    >
      <p class="prompt-target">{{ t(sample.kind) }} · {{ sample.name }}</p>
      <template v-for="field in sample.fields" :key="field.key">
        <p class="shared-scope">{{ t(field.labelKey) }}</p>
        <AgentEditProposalDiff :proposal="field.diff.proposal" inline />
      </template>
    </article>
  </section>
</template>

<style scoped>
.preset-change-review {
  display: grid;
  gap: 10px;
  min-width: 0;
  color: var(--text-primary);
}
p {
  margin: 0;
}
.prompt-target {
  font-weight: 650;
}
.shared-scope,
.previous {
  color: var(--text-secondary);
}
.previous {
  text-decoration: line-through;
}
.member-change {
  display: grid;
  gap: 8px;
  min-width: 0;
  padding: 10px;
  border: 1px solid var(--theme-line-soft);
  border-radius: 8px;
  background: var(--surface-main);
}
.variant-change {
  display: grid;
  gap: 6px;
  min-width: 0;
  padding-top: 6px;
  border-top: 1px solid var(--theme-line-soft);
}
dl {
  display: grid;
  grid-template-columns: minmax(0, 0.4fr) minmax(0, 1fr);
  gap: 4px 12px;
  margin: 0;
}
dt {
  overflow-wrap: anywhere;
  color: var(--text-secondary);
}
dd {
  margin: 0;
  overflow-wrap: anywhere;
}
pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font: inherit;
}
summary {
  cursor: pointer;
}
</style>

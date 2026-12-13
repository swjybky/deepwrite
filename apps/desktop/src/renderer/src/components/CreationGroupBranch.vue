<script setup lang="ts">
import { createScopedTranslator } from "../i18n";
import type { useCreationBookDrag } from "../composables/useCreationBookDrag";
import type { CreationGroup } from "../utils/creationGroups";
import AppIcon from "./AppIcon.vue";

const t = createScopedTranslator("components.treeSection");
defineProps<{
  group: CreationGroup | null;
  count: number;
  index: number;
  drag: ReturnType<typeof useCreationBookDrag>;
}>();
const emit = defineEmits<{
  toggle: [group: CreationGroup];
  edit: [group: CreationGroup];
}>();
</script>

<template>
  <li
    v-if="group"
    class="tree-node creation-group"
    :class="drag.dropClass(group.id)"
  >
    <button
      type="button"
      class="tree-row has-node-action"
      draggable="true"
      :title="group.name"
      :aria-expanded="!group.collapsed"
      :aria-label="
        t(group.collapsed ? 'expandValue' : 'collapseValue', {
          arg0: group.name
        })
      "
      @click="emit('toggle', group)"
      @dragstart="drag.startGroup($event, group.id, index)"
      @dragover="drag.overGroup($event, group.id, index)"
      @dragleave="drag.leave($event, group.id)"
      @drop="drag.dropGroup($event, group.id)"
      @dragend="drag.end"
    >
      <AppIcon name="folder" :size="15" />
      <span class="tree-label">{{ group.name }}</span>
      <span class="tree-badge">{{ count }}</span>
      <span class="tree-chevron" :class="{ 'is-open': !group.collapsed }"
        ><AppIcon name="chevron" :size="13"
      /></span>
    </button>
    <div class="tree-node-action-area">
      <button
        type="button"
        class="tree-node-action"
        :aria-label="t('manageGroup', { name: group.name })"
        :title="t('editGroup')"
        @click="emit('edit', group)"
      >
        <AppIcon name="more" :size="16" />
      </button>
    </div>
    <ul
      v-if="!group.collapsed && count"
      class="tree-children"
      :aria-label="group.name"
    >
      <slot />
    </ul>
  </li>
  <template v-else>
    <li
      v-if="drag.draggingMember.value"
      class="creation-ungroup"
      :class="drag.dropClass(null)"
      @dragover="drag.overGroup($event, null)"
      @dragleave="drag.leave($event, null)"
      @drop="drag.dropGroup($event, null)"
    >
      {{ t("ungroup") }}
    </li>
    <slot />
  </template>
</template>

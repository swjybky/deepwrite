<script setup lang="ts">
defineProps<{ direction: "up" | "down" | "both" | "warning" }>();
</script>

<template>
  <svg
    class="sync-arrow"
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path v-if="direction === 'down'" d="M12 4v13M6 11.5l6 6 6-6M5 21h14" />
    <path v-else-if="direction === 'up'" d="M12 20V7M6 12.5l6-6 6 6M5 3h14" />
    <path
      v-else-if="direction === 'both'"
      d="M8 4v16M4 8l4-4 4 4M16 20V4M12 16l4 4 4-4"
    />
    <path v-else d="M12 4 2.8 20h18.4zM12 10v4.5M12 17.3v.1" />
  </svg>
</template>

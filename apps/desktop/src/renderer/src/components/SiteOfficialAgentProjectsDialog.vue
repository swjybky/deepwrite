<script setup lang="ts">
import type {
  OfficialAgentHost,
  OfficialAgentHostProject
} from "@deepwrite/contracts/renderer";
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { officialAgentPanelT as t } from "../composables/officialAgentPanelLabels";
import { locale } from "../i18n";
import { useCatalogIndexStore } from "../stores/catalogIndexStore";
import { uiMessage } from "../ui-feedback";
import { formatStorageBytes } from "../utils/officialAgentMoney";

const props = defineProps<{
  host: OfficialAgentHost;
  listProjects: (hostId: string) => Promise<
    | {
        hostId: string;
        currentCount: number;
        maxProjectsPerUser: number;
        projects: OfficialAgentHostProject[];
      }
    | undefined
  >;
  deleteProject: (
    hostId: string,
    workId: string
  ) => Promise<
    | {
        deleted: boolean;
        workId: string;
        currentCount: number;
        maxProjectsPerUser: number;
      }
    | undefined
  >;
}>();

const emit = defineEmits<{
  close: [];
}>();

const catalogStore = useCatalogIndexStore();
const loading = ref(true);
const deletingWorkId = ref<string | null>(null);
const errorText = ref<string | null>(null);
const currentCount = ref(0);
const maxProjectsPerUser = ref(props.host.maxProjectsPerUser);
const projects = ref<OfficialAgentHostProject[]>([]);

const localWorkTitles = computed(() => {
  const map = new Map<string, string>();
  const snapshot = catalogStore.snapshot;
  if (!snapshot) return map;
  for (const book of snapshot.books ?? []) {
    if (book.id && book.title) {
      map.set(book.id, book.title);
    }
  }
  for (const node of catalogStore.resourceNodeById.values()) {
    if (node.id && node.label && !map.has(node.id)) {
      map.set(node.id, node.label);
    }
  }
  return map;
});

function displayWorkTitle(workId: string): string {
  const direct = localWorkTitles.value.get(workId);
  if (direct) return direct;
  const suffix = workId.includes(":")
    ? workId.slice(workId.indexOf(":") + 1)
    : workId;
  return localWorkTitles.value.get(suffix) ?? workId;
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "--";
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return iso;
  return new Intl.DateTimeFormat(locale.value, {
    dateStyle: "short",
    timeStyle: "short"
  }).format(new Date(parsed));
}

async function loadProjects(): Promise<void> {
  loading.value = true;
  errorText.value = null;
  try {
    const result = await props.listProjects(props.host.id);
    if (result) {
      currentCount.value = result.currentCount;
      maxProjectsPerUser.value = result.maxProjectsPerUser;
      projects.value = result.projects;
    }
  } catch (error) {
    errorText.value =
      error instanceof Error && error.message.trim()
        ? error.message.trim()
        : t("unknownError");
    uiMessage.error(t("projectsLoadFailed", { reason: errorText.value }));
  } finally {
    loading.value = false;
  }
}

async function handleDelete(project: OfficialAgentHostProject): Promise<void> {
  if (deletingWorkId.value || project.activeRun) return;
  deletingWorkId.value = project.workId;
  errorText.value = null;
  try {
    const result = await props.deleteProject(props.host.id, project.workId);
    if (result) {
      currentCount.value = result.currentCount;
      maxProjectsPerUser.value = result.maxProjectsPerUser;
      projects.value = projects.value.filter(
        (item) => item.workId !== project.workId
      );
      uiMessage.success(
        t("projectsDeletedToast", {
          current: result.currentCount,
          max: result.maxProjectsPerUser
        })
      );
    }
  } catch (error) {
    const reason =
      error instanceof Error && error.message.trim()
        ? error.message.trim()
        : t("unknownError");
    errorText.value = reason;
    uiMessage.error(t("projectsDeleteFailed", { reason }));
  } finally {
    deletingWorkId.value = null;
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape" && !deletingWorkId.value) {
    event.preventDefault();
    event.stopPropagation();
    emit("close");
  }
}

onMounted(() => {
  document.addEventListener("keydown", onKeydown, true);
  void loadProjects();
});

onBeforeUnmount(() => {
  document.removeEventListener("keydown", onKeydown, true);
});
</script>

<template>
  <Teleport to="body">
    <div
      class="dialog-backdrop agent-projects-backdrop"
      @mousedown.self="!deletingWorkId && emit('close')"
    >
      <div
        class="workspace-dialog agent-projects-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="agent-projects-dialog-title"
      >
        <header>
          <div class="projects-title-wrap">
            <h2 id="agent-projects-dialog-title">
              {{ t("projectsDialogTitle", { host: host.name }) }}
            </h2>
            <span class="projects-count-pill">
              {{
                t("projectsCountBadge", {
                  current: currentCount,
                  max: maxProjectsPerUser
                })
              }}
            </span>
          </div>
          <button
            type="button"
            class="dialog-close"
            :aria-label="t('transferDialogClose')"
            :disabled="!!deletingWorkId"
            @click="emit('close')"
          >
            ×
          </button>
        </header>

        <div class="dialog-content">
          <p class="projects-note">{{ t("projectsDialogNote") }}</p>

          <p v-if="errorText" class="projects-error" role="alert">
            {{ errorText }}
          </p>

          <div v-if="loading" class="projects-empty">
            {{ t("projectsLoading") }}
          </div>
          <div v-else-if="projects.length === 0" class="projects-empty">
            {{ t("projectsEmpty") }}
          </div>
          <div v-else class="projects-list">
            <article
              v-for="project in projects"
              :key="project.workId"
              class="project-row"
            >
              <div class="project-info">
                <div class="project-title-line">
                  <strong>{{ displayWorkTitle(project.workId) }}</strong>
                  <span v-if="project.activeRun" class="project-active-badge">
                    {{ t("projectsActiveRunBadge") }}
                  </span>
                </div>
                <small class="project-work-id">{{ project.workId }}</small>
                <small class="project-meta">
                  {{
                    t("projectsSize", {
                      size: formatStorageBytes(project.storageBytes)
                    })
                  }}
                  ·
                  {{
                    t("projectsLastSynced", {
                      time: formatDateTime(project.lastSyncedAt)
                    })
                  }}
                  <template v-if="project.lastRunAt">
                    ·
                    {{
                      t("projectsLastRun", {
                        time: formatDateTime(project.lastRunAt)
                      })
                    }}
                  </template>
                </small>
              </div>
              <button
                type="button"
                class="project-delete-btn"
                :disabled="project.activeRun || deletingWorkId !== null"
                :title="
                  project.activeRun ? t('projectsActiveRunHint') : undefined
                "
                @click="handleDelete(project)"
              >
                {{
                  deletingWorkId === project.workId
                    ? t("projectsDeleting")
                    : t("projectsDelete")
                }}
              </button>
            </article>
          </div>
        </div>

        <footer>
          <button
            type="button"
            :disabled="loading || deletingWorkId !== null"
            @click="loadProjects"
          >
            {{ t("projectsRefresh") }}
          </button>
          <button
            type="button"
            :disabled="deletingWorkId !== null"
            @click="emit('close')"
          >
            {{ t("transferDialogClose") }}
          </button>
        </footer>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.agent-projects-backdrop {
  z-index: 1200;
  padding: 16px;
}

.agent-projects-dialog {
  width: min(580px, calc(100vw - 32px));
  max-height: calc(100dvh - 32px);
  overflow-y: auto;
  border: 1px solid var(--theme-line);
  background: var(--surface-main);
  color: var(--text-primary);
}

.projects-title-wrap {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

h2 {
  margin: 0;
  font-size: 1.1rem;
}

.projects-count-pill {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--surface-muted);
  color: var(--text-secondary);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.dialog-content {
  display: grid;
  gap: 12px;
}

.projects-note {
  margin: 0;
  padding: 10px 12px;
  border: 1px solid var(--theme-line);
  border-radius: 9px;
  background: var(--surface-raised);
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1.6;
}

.projects-error {
  margin: 0;
  padding: 9px 12px;
  border: 1px solid color-mix(in srgb, var(--danger) 40%, var(--theme-line));
  border-radius: 9px;
  background: color-mix(in srgb, var(--danger) 8%, var(--surface-raised));
  color: var(--danger);
  font-size: 12px;
}

.projects-empty {
  padding: 24px 12px;
  text-align: center;
  color: var(--text-tertiary);
  font-size: 13px;
}

.projects-list {
  display: grid;
  gap: 8px;
}

.project-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 14px;
  border: 1px solid var(--theme-line);
  border-radius: 10px;
  background: var(--surface-raised);
}

.project-info {
  display: grid;
  min-width: 0;
  gap: 3px;
}

.project-title-line {
  display: flex;
  align-items: center;
  gap: 8px;
}

.project-title-line strong {
  font-size: 13px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.project-active-badge {
  flex: 0 0 auto;
  padding: 1px 7px;
  border-radius: 999px;
  background: color-mix(in srgb, #f59e0b 18%, transparent);
  color: #b45309;
  font-size: 11px;
}

.project-work-id,
.project-meta {
  color: var(--text-tertiary);
  font-size: 11px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.project-delete-btn {
  flex: 0 0 auto;
  min-height: 32px;
  padding: 5px 11px;
  border: 1px solid color-mix(in srgb, var(--danger) 45%, var(--theme-line));
  border-radius: 8px;
  background: transparent;
  color: var(--danger);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.project-delete-btn:hover:not(:disabled) {
  background: color-mix(in srgb, var(--danger) 10%, transparent);
}

footer {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  padding: 14px 20px;
}

footer button {
  min-height: 34px;
  padding: 7px 13px;
  border: 1px solid var(--theme-line);
  border-radius: 8px;
  background: var(--surface-raised);
  color: var(--text-primary);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}

button:disabled {
  opacity: 0.55;
  cursor: default;
}
</style>

import { computed, reactive, ref, shallowRef } from "vue";
import type { PublicManualRevisionRecord } from "@deepwrite/contracts/renderer";

/** Which revision records go out with an experience. Off until asked for. */
export function useRecordSelection() {
  const published = shallowRef<readonly PublicManualRevisionRecord[]>([]);
  const local = shallowRef<readonly PublicManualRevisionRecord[]>([]);
  const enabled = ref(false);
  const selected = reactive(new Set<string>());

  /** A book's own copy replaces the published one it matches. */
  const records = computed(() => {
    const own = new Map(local.value.map((record) => [record.id, record]));
    const known = new Set(published.value.map(({ id }) => id));
    return [
      ...published.value.map((record) => own.get(record.id) ?? record),
      ...local.value.filter(({ id }) => !known.has(id))
    ];
  });
  const chosen = computed(() =>
    enabled.value ? records.value.filter(({ id }) => selected.has(id)) : []
  );

  /** Starts over, keeping what an edited experience already carries. */
  function reset(current: readonly PublicManualRevisionRecord[] = []): void {
    published.value = current;
    local.value = [];
    selected.clear();
    for (const { id } of current) selected.add(id);
    enabled.value = current.length > 0;
  }

  /** Another book's records are never ticked on the author's behalf. */
  function setLocal(next: readonly PublicManualRevisionRecord[]): void {
    local.value = next;
    const listed = new Set(records.value.map(({ id }) => id));
    for (const id of [...selected]) if (!listed.has(id)) selected.delete(id);
    if (selected.size === 0) enabled.value = false;
  }

  function setEnabled(next: boolean): void {
    enabled.value = next;
    selected.clear();
    if (next) for (const { id } of records.value) selected.add(id);
  }

  function toggle(id: string): void {
    if (!selected.delete(id)) selected.add(id);
  }

  return {
    records,
    enabled,
    selected,
    chosen,
    reset,
    setLocal,
    setEnabled,
    toggle
  };
}

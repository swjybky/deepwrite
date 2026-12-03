import { computed, onScopeDispose, ref, watch } from "vue";

const sharedNow = ref(Date.now());
let activeSubscribers = 0;
let sharedTimer: ReturnType<typeof globalThis.setInterval> | undefined;

function subscribeSharedClock(): void {
  activeSubscribers += 1;
  sharedNow.value = Date.now();
  if (sharedTimer === undefined) {
    sharedTimer = globalThis.setInterval(() => {
      sharedNow.value = Date.now();
    }, 1_000);
  }
}

function unsubscribeSharedClock(): void {
  if (activeSubscribers === 0) return;
  activeSubscribers -= 1;
  if (activeSubscribers === 0 && sharedTimer !== undefined) {
    globalThis.clearInterval(sharedTimer);
    sharedTimer = undefined;
  }
}

export function useConversationActivityClock(active: () => boolean) {
  const frozenNow = ref(Date.now());
  let subscribed = false;

  function release(): void {
    if (!subscribed) return;
    subscribed = false;
    unsubscribeSharedClock();
  }

  watch(
    active,
    (running) => {
      if (running) {
        if (!subscribed) {
          subscribed = true;
          subscribeSharedClock();
        }
      } else {
        frozenNow.value = Date.now();
        release();
      }
    },
    { immediate: true }
  );
  onScopeDispose(release);

  return computed(() => (active() ? sharedNow.value : frozenNow.value));
}

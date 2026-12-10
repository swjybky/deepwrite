import type { DeepWriteApi } from "@deepwrite/contracts";

interface SidebarReads {
  catalog: ReturnType<DeepWriteApi["catalog"]["index"]>;
  longBooks: ReturnType<DeepWriteApi["long"]["list"]>;
  mysteryBooks: ReturnType<NonNullable<DeepWriteApi["mystery"]>["list"]>;
  session: ReturnType<DeepWriteApi["marketplace"]["session"]>;
}

const pending: Partial<SidebarReads> = {};

function prefetch<Key extends keyof SidebarReads>(
  key: Key,
  read: SidebarReads[Key]
): void {
  pending[key] = read;
  // If an early IPC call fails before the shell mounts, its normal loader retries.
  void read.catch(() => {
    if (pending[key] === read) delete pending[key];
  });
}

/** Overlap first-window reads with locale and workspace module loading. */
export function prefetchWorkspaceSidebar(api: DeepWriteApi | undefined): void {
  if (!api) return;
  prefetch("catalog", api.catalog.index());
  prefetch("longBooks", api.long.list());
  if (api.mystery) prefetch("mysteryBooks", api.mystery.list());
  prefetch("session", api.marketplace.session({ preferCached: true }));
}

export function takeSidebarRead<Key extends keyof SidebarReads>(
  key: Key
): SidebarReads[Key] | undefined {
  const read = pending[key];
  delete pending[key];
  return read;
}

import type { VirtualDirectoryCircuitBreakerAlert } from "@deepwrite/contracts";

export function classifyDeletion(path: string, managed = true) {
  if (!managed) return "unmanaged";
  if (
    !path ||
    /^(?:book\/?|book\/(?:_meta.json|CONTEXT.md|plot\/book-line.md|characters\/overview.md|dm\/manual.md|foundation\/(?:thesis-overview|terminology).md)|(?:AGENTS|GEMINI|TOOLS|README)\.md|active\/_bindings.json|library\/_catalog.json)$/u.test(
      path
    ) ||
    /^(?:tools|tasks|\.deepwrite|book\/(?:images|framework|ledger|truth|stages))(?:\/|$)/u.test(
      path
    ) ||
    path.includes("[只读]") ||
    /^book\/(?:[^/]*__)?(?:topic|outline|body)\.md$/u.test(path) ||
    /^book\/volumes(?:\/[^/]+)?\/?$/u.test(path) ||
    /\/(?:_meta\.json|_index\.md)$/u.test(path) ||
    path.startsWith(".agents/skills/deepwrite-bridge/")
  )
    return "hard-protected";
  return "deletable";
}
export const WINDOW_MS = 3000;
export class DeletionGuard {
  private pending = new Map<string, number>();
  inspect(
    missing: string[],
    now = Date.now()
  ): { ready: string[]; alert?: VirtualDirectoryCircuitBreakerAlert } {
    const current = new Set(missing);
    for (const p of this.pending.keys())
      if (!current.has(p)) this.pending.delete(p);
    for (const p of current) if (!this.pending.has(p)) this.pending.set(p, now);
    const recent = [...this.pending].filter(
      ([, when]) => when >= now - WINDOW_MS
    );
    if (recent.length > 5) {
      this.pending.clear();
      return {
        ready: [],
        alert: {
          trippedAt: new Date(now).toISOString(),
          deletedCount: current.size,
          restoredPaths: [...current],
          windowMs: WINDOW_MS,
          message: "Batch deletion blocked"
        }
      };
    }
    const ready = [...this.pending]
      .filter(([, when]) => when <= now - WINDOW_MS)
      .map(([p]) => p);
    for (const p of ready) this.pending.delete(p);
    return { ready };
  }
}

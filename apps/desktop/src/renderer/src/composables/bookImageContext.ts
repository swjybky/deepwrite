import type { BookImageBookRef } from "@deepwrite/contracts";
import { isBookImagePath } from "@deepwrite/contracts/renderer";
import { computed, inject, provide, type InjectionKey, type Ref } from "vue";

export interface BookImageContext {
  book: BookImageBookRef;
}

const bookImageContextKey: InjectionKey<
  Readonly<Ref<BookImageContext | undefined>>
> = Symbol("book-image-context");

export function provideBookImageContext(
  source: () => BookImageContext | undefined
) {
  const context = computed(source);
  provide(bookImageContextKey, context);
  return context;
}

export function useBookImageContext() {
  return inject(
    bookImageContextKey,
    computed(() => undefined)
  );
}

export function resolveBookImageUrl(
  context: BookImageContext,
  path: string
): string | undefined {
  if (!isBookImagePath(path)) return undefined;
  const { projectType, projectId } = context.book;
  return `deepwrite-book-image://asset/${projectType}/${encodeURIComponent(projectId)}/${encodeURIComponent(path.slice("images/".length))}`;
}

export function useBookImageResolver(context = useBookImageContext()) {
  return computed(() => {
    const current = context.value;
    return current
      ? (path: string) => resolveBookImageUrl(current, path)
      : undefined;
  });
}

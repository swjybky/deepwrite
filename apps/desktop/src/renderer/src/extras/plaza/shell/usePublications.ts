import { reactive, ref } from "vue";
import type {
  DeepWriteApi,
  PlazaMyPublication
} from "@deepwrite/contracts/renderer";
import { uiMessage } from "../../../ui-feedback";
import { plazaT, sharedT } from "../plazaLabels";
import {
  PUBLICATION_TYPES,
  publicationTarget,
  type PlazaKind
} from "./plazaKinds";
import { shellT as t } from "./shellLabels";
import type { PlazaAccount } from "./usePlazaAccount";
import { PLAZA_LIST_PAGE_SIZE, usePlazaList } from "./usePlazaList";

export type PublicationsApi = Pick<
  DeepWriteApi,
  "marketplace" | "agentTeamMarketplace" | "plaza"
>;

export interface PublicationsOptions {
  api(): PublicationsApi | undefined;
  account: Pick<PlazaAccount, "signedIn" | "failed">;
}

/** Everything the author published; each change goes to its own plaza's API. */
export function usePublications({ api, account }: PublicationsOptions) {
  const kind = ref<PlazaKind | "">("");
  /** Items with a request in flight; their buttons wait for it. */
  const busy = reactive(new Set<string>());

  const {
    list,
    load: loadPage,
    clear
  } = usePlazaList<PlazaMyPublication>(
    async (page) => {
      const available = api();
      if (!available) throw new Error(t("unavailable"));
      return available.plaza.publications({
        ...(kind.value ? { type: PUBLICATION_TYPES[kind.value] } : {}),
        page,
        pageSize: PLAZA_LIST_PAGE_SIZE
      });
    },
    (error) => account.failed(error, t("loadPublicationsFailed"))
  );

  async function load(page?: number): Promise<void> {
    if (account.signedIn) await loadPage(page);
    else clear();
  }

  async function run(
    item: PlazaMyPublication,
    fallback: string,
    task: (api: PublicationsApi) => Promise<void>
  ): Promise<void> {
    const available = api();
    if (!available || busy.has(item.id)) return;
    busy.add(item.id);
    try {
      await task(available);
    } catch (error) {
      await account.failed(error, fallback);
    } finally {
      busy.delete(item.id);
    }
  }

  const setEnabled = (item: PlazaMyPublication, enabled: boolean) =>
    run(item, sharedT("toggleFailed"), async (available) => {
      const target = publicationTarget(item);
      const { id } = target;
      const updated =
        target.kind === "skills"
          ? await available.marketplace.setEnabled({
              contentType: target.contentType,
              id,
              enabled
            })
          : target.kind === "teams"
            ? await available.agentTeamMarketplace.setEnabled({ id, enabled })
            : await available.plaza.setEnabled({
                contentType: target.contentType,
                id,
                enabled
              });
      const row = list.items.find((candidate) => candidate.id === id);
      if (row)
        Object.assign(row, {
          enabled: updated.enabled,
          status: updated.status,
          version: updated.version,
          updatedAt: updated.updatedAt
        });
      uiMessage.success(
        plazaT(
          !updated.enabled
            ? "disabled"
            : updated.status === "published"
              ? "enabledPublished"
              : "enabledPending"
        )
      );
    });

  /** Resolves to false when the item is still there. */
  async function remove(item: PlazaMyPublication): Promise<boolean> {
    let removed = false;
    await run(item, plazaT("deleteFailed"), async (available) => {
      const target = publicationTarget(item);
      const { id } = target;
      if (target.kind === "skills")
        await available.marketplace.delete({
          contentType: target.contentType,
          id
        });
      else if (target.kind === "teams")
        await available.agentTeamMarketplace.delete({ id });
      else
        await available.plaza.delete({ contentType: target.contentType, id });
      removed = true;
      uiMessage.success(plazaT("deletedNotice"));
      await load();
    });
    return removed;
  }

  return { list, kind, busy, load, setEnabled, remove };
}

import { startVirtualDirectory } from "./stores/virtualDirectoryStore";
import { installNativeTextContextMenu } from "./composables/nativeTextContextMenu";
import { createPinia } from "pinia";
import { createApp } from "vue";
import { detachedKey } from "./composables/detachedKey";
import App from "./App.vue";
import {
  i18n,
  locale,
  registerLocaleCatalogLoader,
  setAppLanguage
} from "./i18n";
import { ensureMessageCatalogLoaded } from "./i18n/load-messages";
import StartupFailure from "./i18n/StartupFailure.vue";
import { initializeAppLanguage } from "./i18n/bootstrap";
import { deepwriteApi } from "./api/deepwrite";
import { prefetchWorkspaceSidebar } from "./api/workspaceStartupReads";
import "./styles.css";

registerLocaleCatalogLoader(ensureMessageCatalogLoaded);

const platform = /Mac|Macintosh/.test(navigator.userAgent) ? "darwin" : "other";
document.documentElement.dataset.platform = platform;

const textContextMenu = deepwriteApi()?.textContextMenu;
if (textContextMenu) {
  const dispose = installNativeTextContextMenu(textContextMenu);
  import.meta.hot?.dispose(dispose);
}

async function mountApplication(): Promise<void> {
  if (!detachedKey) prefetchWorkspaceSidebar(deepwriteApi());
  setAppLanguage("auto", navigator.language);
  try {
    await initializeAppLanguage(
      deepwriteApi()?.generalSettings,
      navigator.language,
      document.documentElement
    );
    await ensureMessageCatalogLoaded(locale.value);
    createApp(App).use(createPinia()).use(i18n).mount("#app");
    const stop = !detachedKey && startVirtualDirectory();
    if (stop) import.meta.hot?.dispose(stop);
  } catch (error) {
    console.error("Application language initialization failed.", error);
    createApp(StartupFailure).use(i18n).mount("#app");
  }
}

void mountApplication();

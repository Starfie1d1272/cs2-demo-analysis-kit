/** Narrow native lookup; portable and macOS updates remain manual. */
import type { UpdateInfo } from "./update";
import { APP_VERSION, currentPlatform, parseManifest, RELEASES_PAGE, semverLess } from "./update";

interface PywebviewApi {
  check_update?(): Promise<Record<string, unknown> | null>;
  startup_update_status?(): Promise<{ status: string; message: string } | null>;
}

/** 获取 pywebview API 对象（无桥时返回 null）。 */
function getPywebviewApi(): PywebviewApi | null {
  if (typeof window === "undefined") return null;
  const api = (window as unknown as { pywebview?: { api?: Partial<PywebviewApi> } }).pywebview?.api;
  if (!api) return null;
  return api as PywebviewApi;
}

export async function checkForUpdateViaBridge(): Promise<{
  checked: boolean;
  update: UpdateInfo | null;
}> {
  const api = getPywebviewApi();
  if (!api?.check_update) return { checked: false, update: null };
  const state = await api.startup_update_status?.();
  if (state) {
    if (state.status === "failed") throw new Error(state.message);
    return { checked: true, update: null };
  }
  try {
    const manifest = parseManifest(await api.check_update());
    if (!manifest) return { checked: false, update: null };
    const { version, notes, assets } = manifest;
    if (!semverLess(APP_VERSION, version)) return { checked: true, update: null };
    const platform = currentPlatform();
    const asset = platform ? assets[platform] : undefined;
    return { checked: true, update: { latest: version, url: RELEASES_PAGE, notes, asset } };
  } catch {
    return { checked: false, update: null };
  }
}

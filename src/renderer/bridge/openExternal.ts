// Open an external URL in the user's system browser. In a Tauri webview a plain
// <a target="_blank"> does nothing, so links must route through the opener
// plugin. Use this for every job/contact link.
import { openUrl } from "@tauri-apps/plugin-opener";

export async function openExternal(url: string): Promise<void> {
  if (!url) return;
  try {
    await openUrl(url);
  } catch (e) {
    console.error("Failed to open external URL:", url, e);
  }
}

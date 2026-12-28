// Bring-your-own-cloud sync. The app keeps an ENCRYPTED backup in a folder the
// user controls (their Dropbox/Drive/iCloud); other devices read it from the
// same synced folder. No creator server, no creator access — the cloud only
// ever holds ciphertext, and the passphrase stays on the device (OS vault).
//
// Conflict model: last-write-wins by the bundle's exportedAt timestamp, with a
// confirmation before overwriting local data.
import { invoke } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import type { ExportBundle, ImportSummary } from "@shared/storage";
import { TauriStorage } from "./storageClient";

const storage = new TauriStorage();

const FOLDER_KEY = "syncFolder";
const LAST_PULLED_KEY = "syncLastPulledExportedAt";

export interface SyncStatus {
  folder: string | null;
  hasPassphrase: boolean;
  remote: { exists: boolean; exportedAt: string | null };
  // True when the remote backup is newer than what we last pulled.
  newerAvailable: boolean;
}

async function getSetting(key: string): Promise<string | null> {
  return invoke<string | null>("get_setting", { key });
}
async function setSetting(key: string, value: string): Promise<void> {
  await invoke("set_setting", { key, value });
}

export async function getSyncFolder(): Promise<string | null> {
  return getSetting(FOLDER_KEY);
}

// Let the user choose their cloud-synced folder.
export async function chooseSyncFolder(): Promise<string | null> {
  const picked = await openDialog({ directory: true, multiple: false, title: "Choose your sync folder (e.g. inside Dropbox/Drive)" });
  if (!picked || typeof picked !== "string") return null;
  await setSetting(FOLDER_KEY, picked);
  return picked;
}

export async function clearSyncFolder(): Promise<void> {
  await setSetting(FOLDER_KEY, "");
  await invoke("sync_clear_passphrase");
}

export function hasPassphrase(): Promise<boolean> {
  return invoke<boolean>("sync_has_passphrase");
}

export async function setPassphrase(passphrase: string): Promise<void> {
  await invoke("sync_store_passphrase", { passphrase });
}

// Read + decrypt the remote bundle, or null if absent/undecryptable.
async function readRemoteBundle(folder: string, passphrase: string): Promise<ExportBundle | null> {
  const contents = await invoke<string | null>("sync_read", { folder });
  if (!contents) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(contents);
  } catch {
    return null;
  }
  const isEnc = await invoke<boolean>("backup_is_encrypted", { value: parsed });
  if (isEnc) {
    const json = await invoke<string>("backup_decrypt", { envelope: parsed, passphrase });
    return JSON.parse(json) as ExportBundle;
  }
  return parsed as ExportBundle;
}

// Current sync status: folder set? passphrase stored? is a newer remote backup
// available to pull? Safe to call on launch and after changes.
export async function getStatus(passphrase?: string): Promise<SyncStatus> {
  const folder = await getSyncFolder();
  const hasPass = await hasPassphrase();
  const status: SyncStatus = {
    folder,
    hasPassphrase: hasPass,
    remote: { exists: false, exportedAt: null },
    newerAvailable: false,
  };
  if (!folder) return status;
  const info = await invoke<{ exists: boolean; modified_ms: number }>("sync_info", { folder });
  status.remote.exists = info.exists;
  if (!info.exists) return status;

  // Need the passphrase to read exportedAt. Use the stored one if present.
  const pass = passphrase ?? (hasPass ? (await invoke<string | null>("sync_get_passphrase")) ?? "" : "");
  if (!pass) return status; // can't inspect without a passphrase
  try {
    const remote = await readRemoteBundle(folder, pass);
    if (remote) {
      status.remote.exportedAt = remote.exportedAt;
      const lastPulled = await getSetting(LAST_PULLED_KEY);
      status.newerAvailable = !lastPulled || remote.exportedAt > lastPulled;
    }
  } catch {
    // Wrong passphrase or unreadable — leave newerAvailable false; UI can retry.
  }
  return status;
}

// Push local data to the sync folder (always encrypted). Uses the stored
// passphrase, or the one passed in (which it also stores for next time).
export async function push(passphrase?: string): Promise<{ ok: boolean; error?: string }> {
  const folder = await getSyncFolder();
  if (!folder) return { ok: false, error: "No sync folder set." };
  const pass = passphrase ?? (await invoke<string | null>("sync_get_passphrase"));
  if (!pass) return { ok: false, error: "No sync passphrase set." };
  if (passphrase) await setPassphrase(passphrase);
  try {
    const bundle = await storage.exportAll();
    const env = await invoke<unknown>("backup_encrypt", { data: JSON.stringify(bundle), passphrase: pass });
    await invoke("sync_write", { folder, contents: JSON.stringify(env, null, 2) });
    // Record what we just wrote as "last pulled" too, so we don't flag our own
    // push as a newer remote to re-import.
    await setSetting(LAST_PULLED_KEY, bundle.exportedAt);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}

// Pull the remote backup into local data (replace). Last-write-wins: the caller
// confirms first. Returns the import summary.
export async function pull(passphrase?: string): Promise<ImportSummary> {
  const folder = await getSyncFolder();
  if (!folder) throw new Error("No sync folder set.");
  const pass = passphrase ?? (await invoke<string | null>("sync_get_passphrase"));
  if (!pass) throw new Error("No sync passphrase set.");
  if (passphrase) await setPassphrase(passphrase);
  const remote = await readRemoteBundle(folder, pass);
  if (!remote) throw new Error("No readable backup found in the sync folder.");
  const summary = await storage.importAll(remote, "replace");
  await setSetting(LAST_PULLED_KEY, remote.exportedAt);
  return summary;
}

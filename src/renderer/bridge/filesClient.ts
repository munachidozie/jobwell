// File-dialog operations for the Tauri frontend: resume import, LinkedIn CSV
// import, document export, and encrypted data export/import. Uses the Tauri
// dialog + fs plugins; backup crypto runs in Rust (byte-compatible .jobwell).
//
// HONEST LIMITATION (tracked): PDF/DOCX resume extraction and PDF/DOCX document
// generation relied on Node libraries (pdf-parse, mammoth, pdfkit, docx) that
// don't run in the webview. For now, resume import supports .txt/.md, and
// document export writes .txt. Rich formats are a dedicated follow-up (likely
// Rust crates or a sidecar).
import { invoke } from "@tauri-apps/api/core";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { readTextFile, writeTextFile } from "@tauri-apps/plugin-fs";
import type { ImportSummaryDTO, Resume } from "@shared/types";
import { TauriStorage } from "./storageClient";
import { jobServiceWeb } from "./jobServiceWeb";

const storage = new TauriStorage();

// ---- Resume import (PDF / DOCX / text) ----
// Text extraction runs in Rust (extract_resume_text), so PDF and Word work in
// the Tauri webview. The picked file's path is handed to Rust, which dispatches
// by extension and returns plain text.
export async function importResume(): Promise<Resume | null> {
  const path = await openDialog({
    title: "Import resume",
    multiple: false,
    filters: [{ name: "Resume", extensions: ["pdf", "docx", "txt", "md"] }],
  });
  if (!path || typeof path !== "string") return null;
  const text = (await invoke<string>("extract_resume_text", { path })).trim();
  const fileName = path.split(/[\\/]/).pop() ?? "resume";
  return storage.saveResume(fileName, text);
}

// ---- LinkedIn data-export import (Profile/Positions/Education/Skills CSVs) ----
// LinkedIn gives you a folder of CSVs (Settings → Data Privacy → Get a copy of
// your data). The user multi-selects the relevant CSVs; we route each by
// filename and collate into structured profile data for them to confirm.
export async function importLinkedInProfile(): Promise<
  import("@shared/linkedinProfile").LinkedInProfileData | null
> {
  const picked = await openDialog({
    title: "Import LinkedIn export CSVs (Profile, Positions, Education, Skills)",
    multiple: true,
    filters: [{ name: "CSV", extensions: ["csv"] }],
  });
  if (!picked) return null;
  const paths = Array.isArray(picked) ? picked : [picked];
  if (paths.length === 0) return null;

  const files: { profile?: string; positions?: string; education?: string; skills?: string } = {};
  for (const p of paths) {
    const name = p.split(/[\\/]/).pop()?.toLowerCase() ?? "";
    const text = await readTextFile(p);
    if (name.includes("profile")) files.profile = text;
    else if (name.includes("position")) files.positions = text;
    else if (name.includes("education")) files.education = text;
    else if (name.includes("skill")) files.skills = text;
  }
  const { collateLinkedInExport } = await import("@shared/linkedinProfile");
  return collateLinkedInExport(files);
}

// ---- LinkedIn connections CSV import (dialog → text → shared parser) ----
export async function importContacts(
  mode: "replace" | "merge",
): Promise<(import("@shared/contacts").ContactImportResult & { stored: number }) | null> {
  const path = await openDialog({
    title: "Import LinkedIn connections (Connections.csv)",
    multiple: false,
    filters: [{ name: "CSV", extensions: ["csv"] }],
  });
  if (!path || typeof path !== "string") return null;
  const text = await readTextFile(path);
  return jobServiceWeb.importContactsFromText(text, mode);
}

// ---- Document export (plain text for now) ----
export async function exportDocument(
  _format: "pdf" | "docx",
  title: string,
  body: string,
  suggestedName: string,
): Promise<{ saved: boolean; path?: string }> {
  // Rich formats aren't available in this build; export as .txt so the content
  // is never trapped. The chosen format is recorded in the filename note.
  const path = await saveDialog({
    title: "Export document",
    defaultPath: `${suggestedName}.txt`,
    filters: [{ name: "Text", extensions: ["txt"] }],
  });
  if (!path) return { saved: false };
  await writeTextFile(path, `${title}\n\n${body}\n`);
  return { saved: true, path };
}

// ---- Encrypted / plain data export ----
export async function exportData(
  passphrase?: string,
): Promise<{ saved: boolean; path?: string; encrypted?: boolean }> {
  const bundle = await storage.exportAll();
  const encrypted = !!passphrase;
  const path = await saveDialog({
    title: "Export JobWell data",
    defaultPath: encrypted ? "jobwell-backup.jobwell" : "jobwell-backup.json",
    filters: encrypted
      ? [{ name: "JobWell encrypted backup", extensions: ["jobwell"] }]
      : [{ name: "JobWell backup", extensions: ["json"] }],
  });
  if (!path) return { saved: false };
  let contents: string;
  if (encrypted) {
    const env = await invoke<unknown>("backup_encrypt", {
      data: JSON.stringify(bundle),
      passphrase,
    });
    contents = JSON.stringify(env, null, 2);
  } else {
    contents = JSON.stringify(bundle, null, 2);
  }
  await writeTextFile(path, contents);
  return { saved: true, path, encrypted };
}

// ---- Data import (auto-detect encrypted; prompt for passphrase if needed) ----
export async function importData(
  mode: "merge" | "replace",
  passphrase?: string,
): Promise<ImportSummaryDTO | { needsPassphrase: true } | null> {
  const path = await openDialog({
    title: "Import JobWell data",
    multiple: false,
    filters: [{ name: "JobWell backup", extensions: ["json", "jobwell"] }],
  });
  if (!path || typeof path !== "string") return null;
  const raw = await readTextFile(path);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("That file isn't a valid JobWell backup.");
  }
  let bundleJson: unknown = parsed;
  const isEnc = await invoke<boolean>("backup_is_encrypted", { value: parsed });
  if (isEnc) {
    if (!passphrase) return { needsPassphrase: true };
    const decrypted = await invoke<string>("backup_decrypt", {
      envelope: parsed,
      passphrase,
    });
    bundleJson = JSON.parse(decrypted);
  }
  return storage.importAll(bundleJson as never, mode) as unknown as Promise<ImportSummaryDTO>;
}

// ---- Delete all data ----
export async function deleteAllData(): Promise<void> {
  await storage.wipeAll();
  await invoke("ai_clear_key");
}

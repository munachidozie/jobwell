// Thin typed client over the Rust storage commands (invoke). This mirrors the
// old `Storage` interface — raw persistence only, no business logic. The
// frontend JobService builds on top of it (matching, eligibility, dedup, truth
// gate all run here in TS, exactly as the portable core always did).
import { invoke } from "@tauri-apps/api/core";
import { EXPORT_SCHEMA_VERSION } from "@shared/storage";
import type {
  AiConfigRow,
  ExportBundle,
  FxRates,
  ImportMode,
  ImportSummary,
  Storage,
  StoredJobSource,
  StatusHistoryEntry,
} from "@shared/storage";
import type {
  Application,
  ApplicationStatus,
  Job,
  JobFilter,
  Profile,
  Resume,
  SavedSearch,
  AiProvider,
} from "@shared/types";
import type { Contact, ParsedContact } from "@shared/contacts";

export class TauriStorage implements Storage {
  async getProfile(): Promise<Profile | null> {
    return invoke<Profile | null>("get_profile");
  }
  async saveProfile(profile: Omit<Profile, "id">): Promise<Profile> {
    return invoke<Profile>("save_profile", { profile });
  }

  async listJobs(): Promise<Job[]> {
    return invoke<Job[]>("list_jobs");
  }
  async upsertJobs(jobs: Job[]): Promise<number> {
    return invoke<number>("upsert_jobs", { jobs });
  }
  async deleteJobs(ids: string[]): Promise<void> {
    await invoke("delete_jobs", { ids });
  }

  async listApplications(): Promise<Application[]> {
    return invoke<Application[]>("list_applications");
  }
  async setApplicationStatus(
    jobId: string,
    status: ApplicationStatus,
    notes?: string,
  ): Promise<Application> {
    return invoke<Application>("set_application_status", { jobId, status, notes });
  }
  async setReminder(jobId: string, reminderAt: string | null): Promise<Application> {
    return invoke<Application>("set_reminder", { jobId, reminderAt });
  }
  async deleteApplication(jobId: string): Promise<void> {
    await invoke("delete_application", { jobId });
  }
  async listStatusHistory(): Promise<StatusHistoryEntry[]> {
    return invoke<StatusHistoryEntry[]>("list_status_history");
  }

  async listSavedSearches(): Promise<SavedSearch[]> {
    return invoke<SavedSearch[]>("list_saved_searches");
  }
  async createSavedSearch(
    name: string,
    filter: JobFilter,
    alert: boolean,
  ): Promise<SavedSearch> {
    return invoke<SavedSearch>("create_saved_search", { name, filter, alert });
  }
  async deleteSavedSearch(id: number): Promise<void> {
    await invoke("delete_saved_search", { id });
  }
  async updateSavedSearchSeen(id: number, jobIds: string[]): Promise<void> {
    await invoke("update_saved_search_seen", { id, jobIds });
  }

  async getResume(): Promise<Resume | null> {
    return invoke<Resume | null>("get_resume");
  }
  async saveResume(fileName: string, text: string): Promise<Resume> {
    return invoke<Resume>("save_resume", { fileName, text });
  }
  // Multiple-resume support.
  async listResumes(): Promise<Resume[]> {
    return invoke<Resume[]>("list_resumes");
  }
  async deleteResume(id: number): Promise<void> {
    await invoke("delete_resume", { id });
  }
  // The combined text of ALL resumes — the collated profile picture used by the
  // truth gate, cover letters, matching, and the assistant.
  async combinedResumeText(): Promise<string> {
    return invoke<string>("combined_resume_text");
  }

  async getAiConfig(): Promise<AiConfigRow> {
    return invoke<AiConfigRow>("get_ai_config");
  }
  async saveAiConfig(
    provider: AiProvider,
    model: string | null,
    baseUrl: string | null,
  ): Promise<void> {
    await invoke("save_ai_config", { provider, model, baseUrl });
  }

  async listJobSources(): Promise<StoredJobSource[]> {
    return invoke<StoredJobSource[]>("list_job_sources");
  }
  async addJobSource(source: Omit<StoredJobSource, "id">): Promise<StoredJobSource> {
    return invoke<StoredJobSource>("add_job_source", { source });
  }
  async deleteJobSource(id: number): Promise<void> {
    await invoke("delete_job_source", { id });
  }

  async getFxRates(): Promise<FxRates | null> {
    return invoke<FxRates | null>("get_fx_rates");
  }
  async saveFxRates(rates: FxRates): Promise<void> {
    await invoke("save_fx_rates", { fx: rates });
  }

  async listContacts(): Promise<Contact[]> {
    return invoke<Contact[]>("list_contacts");
  }
  async replaceContacts(contacts: ParsedContact[]): Promise<number> {
    return invoke<number>("replace_contacts", { contacts });
  }
  async addContacts(contacts: ParsedContact[]): Promise<number> {
    return invoke<number>("add_contacts", { contacts });
  }
  async deleteContact(id: number): Promise<void> {
    await invoke("delete_contact", { id });
  }
  async clearContacts(): Promise<void> {
    await invoke("clear_contacts");
  }

  async wipeAll(): Promise<void> {
    await invoke("wipe_all");
  }

  // Gather every table into the portable bundle (no secrets — the API key stays
  // in the OS vault). Mirrors the old SqliteStorage.exportAll.
  async exportAll(): Promise<ExportBundle> {
    const [profile, jobs, applications, savedSearches, resume, aiConfig, jobSources, contacts] =
      await Promise.all([
        this.getProfile(),
        this.listJobs(),
        this.listApplications(),
        this.listSavedSearches(),
        this.getResume(),
        this.getAiConfig(),
        this.listJobSources(),
        this.listContacts(),
      ]);
    return {
      schemaVersion: EXPORT_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      app: "jobwell",
      appVersion: "0.2.0",
      data: { profile, jobs, applications, savedSearches, resume, aiConfig, jobSources, contacts },
    };
  }

  // Load a bundle. `replace` wipes first; `merge` overlays. Mirrors the old
  // SqliteStorage.importAll, including v1 (no contacts) tolerance.
  async importAll(bundle: ExportBundle, mode: ImportMode): Promise<ImportSummary> {
    const notes: string[] = [];
    if (bundle.app !== "jobwell") throw new Error("Not a JobWell export file.");
    if (bundle.schemaVersion > EXPORT_SCHEMA_VERSION) {
      notes.push(
        `File is schema v${bundle.schemaVersion}; this app understands v${EXPORT_SCHEMA_VERSION}. Newer fields were ignored.`,
      );
    }
    const d = bundle.data;
    if (mode === "replace") {
      await this.wipeAll();
      notes.push("Replaced all local data.");
    }
    let profileImported = false;
    if (d.profile) {
      const { id: _id, ...rest } = d.profile;
      await this.saveProfile(rest);
      profileImported = true;
    }
    const jobsImported = await this.upsertJobs(d.jobs ?? []);
    for (const a of d.applications ?? []) {
      await this.setApplicationStatus(a.jobId, a.status, a.notes);
    }
    for (const sv of d.savedSearches ?? []) {
      await this.createSavedSearch(sv.name, sv.filter, sv.alert);
    }
    let resumeImported = false;
    if (d.resume) {
      await this.saveResume(d.resume.fileName, d.resume.text);
      resumeImported = true;
    }
    if (d.aiConfig) {
      await this.saveAiConfig(d.aiConfig.provider, d.aiConfig.model, d.aiConfig.baseUrl);
      notes.push("AI provider settings imported (API keys never travel in exports).");
    }
    let jobSourcesImported = 0;
    for (const src of d.jobSources ?? []) {
      await this.addJobSource({
        provider: src.provider,
        board: src.board,
        label: src.label,
        enabled: src.enabled,
        custom: src.custom ?? null,
      });
      jobSourcesImported++;
    }
    const contactsImported = await this.addContacts(d.contacts ?? []);
    return {
      schemaVersion: bundle.schemaVersion,
      jobsImported,
      applicationsImported: (d.applications ?? []).length,
      savedSearchesImported: (d.savedSearches ?? []).length,
      profileImported,
      resumeImported,
      jobSourcesImported,
      contactsImported,
      notes,
    };
  }
}

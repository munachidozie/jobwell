// The Tauri implementation of the JobWellApi bridge. Replaces the Electron
// preload: the renderer calls `window.jobwell.*`, which here routes to the
// frontend JobService (business logic in TS) + Rust storage, or to stubs for
// features whose migration phase hasn't landed.
//
// Phase 1 (done): everything storage-backed + pure logic — profile, jobs with
// match/eligibility/pay, tracker, saved searches, status history, contacts
// list/delete, job sources, AI config read.
// Deferred (clear errors/placeholders until their phase):
//   Phase 3 — HTTP: refreshJobs, resolveJobLink/addManual/registerSite, fx
//   Phase 4 — AI: coverLetter, tailorResume, interview, outreach, setAiConfig
//   File dialogs — importResume, importContacts, exportData/importData,
//                  exportDocument
//   Phase 5 — sync: export/import
import { invoke } from "@tauri-apps/api/core";
import type { JobWellApi } from "@shared/types";
import { jobServiceWeb } from "./jobServiceWeb";
import * as files from "./filesClient";

export async function ping(): Promise<string> {
  return invoke<string>("ping");
}

export function createTauriBridge(): JobWellApi {
  const s = jobServiceWeb;
  return {
    // ---- Profile (Phase 1) ----
    getProfile: () => s.getProfile(),
    saveProfile: (p) => s.saveProfile(p),
    addSupplementaryFact: (fact) => s.addSupplementaryFact(fact),
    removeSupplementaryFact: (fact) => s.removeSupplementaryFact(fact),

    // ---- Jobs (Phase 1 for list/history) ----
    listJobs: () => s.listJobs(),
    listStatusHistory: () => s.listStatusHistory(),

    // ---- Tracker (Phase 1) ----
    setApplicationStatus: (jobId, status, notes) =>
      s.setApplicationStatus(jobId, status, notes),
    setReminder: (jobId, reminderAt) => s.setReminder(jobId, reminderAt),
    untrack: (jobId) => s.untrack(jobId),

    // ---- Saved searches (Phase 1) ----
    listSavedSearches: () => s.listSavedSearches(),
    createSavedSearch: (name, filter, alert) =>
      s.createSavedSearch(name, filter, alert),
    deleteSavedSearch: (id) => s.deleteSavedSearch(id),
    markSavedSearchSeen: (id) => s.markSavedSearchSeen(id),

    // ---- Resumes (multiple; analysis uses the collated text) ----
    getResume: () => s.getResume(),
    listResumes: () => s.listResumes(),
    deleteResume: (id) => s.deleteResume(id),
    suggestProfileFromResumes: () => s.suggestProfileFromResumes(),
    importLinkedInProfile: () => files.importLinkedInProfile(),
    analyzeResume: async () => {
      // Analyze against the COMBINED text of all resumes.
      const combined = await invoke<string>("combined_resume_text");
      if (!combined.trim()) return null;
      const { readability, keywordGap } = await import("@shared/resume");
      const jobs = await s.listJobs();
      const topGaps = jobs
        .map(({ job }) => {
          const gap = keywordGap(combined, job);
          return {
            jobId: job.id,
            title: job.title,
            company: job.company,
            coverage: gap.coverage,
            missing: gap.missing.slice(0, 10),
          };
        })
        .sort((a, b) => b.coverage - a.coverage)
        .slice(0, 10);
      return { readability: readability(combined), topGaps };
    },
    tailorForJob: async (jobId) => {
      const combined = await invoke<string>("combined_resume_text");
      if (!combined.trim()) return null;
      const jobs = await s.listJobs();
      const job = jobs.find((j) => j.job.id === jobId)?.job;
      if (!job) return null;
      const { tailorTruthfully } = await import("@shared/resume");
      return { ...tailorTruthfully(combined, job) };
    },

    // ---- Contacts (Phase 1: list/delete/clear/whoToMessage; import later) ----
    listContacts: () => s.listContacts(),
    deleteContact: (id) => s.deleteContact(id),
    clearContacts: () => s.clearContacts(),
    whoToMessage: async () => {
      const { rankContacts } = await import("@shared/contacts");
      const { formatRoles } = await import("@shared/synonyms");
      const [contacts, profile, apps, jobs] = await Promise.all([
        s.listContacts(),
        s.getProfile(),
        invoke<import("@shared/types").Application[]>("list_applications"),
        invoke<import("@shared/types").Job[]>("list_jobs"),
      ]);
      const jobById = new Map(jobs.map((j) => [j.id, j]));
      const companies = new Set<string>();
      for (const a of apps) {
        if (a.status === "Rejected" || a.status === "Archived") continue;
        const job = jobById.get(a.jobId);
        if (job?.company) companies.add(job.company.toLowerCase().trim());
      }
      return rankContacts(contacts, {
        targetCompanies: [...companies],
        jobFunction: formatRoles(profile?.jobFunction ?? []),
      });
    },

    // ---- Job sources (Phase 1) ----
    listJobSources: () => s.listJobSources(),
    addJobSource: (source) => s.addJobSource(source),
    deleteJobSource: (id) => s.deleteJobSource(id),
    validateCustomSource: async (cfg) => {
      const { validateCustomConfig } = await import("@shared/customSource");
      const error = validateCustomConfig(cfg as never);
      return { ok: error === null, error };
    },

    // ---- AI config (Phase 4) ----
    getAiConfig: () => s.getAiConfig(),
    setAiConfig: (config) => s.setAiConfig(config),

    // ---- HTTP: feed refresh, FX, add-by-link (Phase 3) ----
    refreshJobs: () => s.refreshJobs(),
    getFxStatus: () => s.getFxStatus(),
    resolveJobLink: (url) => s.resolveJobLink(url),
    addManualJob: (input) => s.addManualJob(input),
    registerSiteAsSource: (input) => s.registerSiteAsSource(input),

    // ---- AI documents (Phase 4) ----
    generateCoverLetter: (jobId, gapFacts) => s.generateCoverLetter(jobId, gapFacts),
    tailorResumeWithAi: (jobId, gapFacts) => s.tailorResumeWithAi(jobId, gapFacts),
    prepInterview: (jobId) => s.prepInterview(jobId),
    mockInterviewTurn: (setup, transcript) => s.mockInterviewTurn(setup, transcript),
    askAssistant: (question) => s.askAssistant(question),
    draftOutreach: (contactId) => s.draftOutreach(contactId),

    // ---- File dialogs + data export/import (Phase 4) ----
    importResume: () => files.importResume(),
    importContacts: (mode) => files.importContacts(mode),
    importContactsFromText: (csvText, mode) => s.importContactsFromText(csvText, mode),
    exportData: (passphrase) => files.exportData(passphrase),
    importData: (mode, passphrase) => files.importData(mode, passphrase),
    deleteAllData: () => files.deleteAllData(),
    exportDocument: (format, title, body, suggestedName) =>
      files.exportDocument(format, title, body, suggestedName),

    // ================= Deferred =================
    // Browser extension (deferred feature)
    getExtensionPairing: async () => ({ port: 0, token: "" }),
  };
}

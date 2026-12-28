// The application core, running in the frontend (TypeScript), backed by the
// Rust storage client. This is the Tauri-era equivalent of the old Electron
// JobService: all business logic (match scoring, eligibility, pay parsing,
// dedup inputs, truth-gate-ready data) stays in portable TS; only raw
// persistence (and, in later phases, HTTP/AI/files) crosses into Rust.
//
// Phase 1 implements the storage-backed + pure-logic surface. HTTP (refresh,
// job-by-link, FX), AI (cover letter, tailoring, interview, outreach), file
// dialogs (resume/CSV import, export), and sync are stubbed with clear errors
// until their phases.
import type {
  JobWithMatch,
  Profile,
  Application,
  ApplicationStatus,
  JobFilter,
  SavedSearch,
  SavedSearchWithCount,
  Resume,
  JobSourceDTO,
  AiConfigPublic,
} from "@shared/types";
import { scoreJob } from "@shared/matching";
import { assessEligibility, classifyEligibility } from "@shared/eligibility";
import { formatPay, parsePay } from "@shared/parsers";
import { applyFilter } from "@shared/filtering";
import { checkTruth, type TruthSources } from "@shared/truthGate";
import { formatRoles } from "@shared/synonyms";
import type { AiConfigInput, AiResult, BoardRef, InterviewPrep } from "@shared/types";
import { TauriStorage } from "./storageClient";
import { fetchBoardsWeb, fetchCustomWeb, fetchFxRatesWeb } from "./scrapersWeb";
import { resolveJobLinkWeb } from "./jobLinkWeb";
import { aiClearKey, aiHasKey, aiStoreKey, chat } from "./aiClient";

const storage = new TauriStorage();

// Build the truth-gate allowed-fact set from the user's real data (+ any
// gap-fill facts they typed). Ported from the Electron JobService.truthSources.
async function truthSources(
  jobId?: string,
  extraFacts?: string[],
): Promise<TruthSources | null> {
  const [profile, resume] = await Promise.all([
    storage.getProfile(),
    storage.getResume(),
  ]);
  if (!profile && !resume && !(extraFacts && extraFacts.length)) return null;
  const job = jobId ? (await storage.listJobs()).find((j) => j.id === jobId) : undefined;
  const saved = profile?.supplementaryFacts ?? [];
  const allExtra = [...saved, ...(extraFacts ?? [])].filter((f) => f.trim()).join("\n");
  return {
    resumeText: `${resume?.text ?? ""}${allExtra ? `\n${allExtra}` : ""}`,
    profileSkills: profile?.skills ?? [],
    profileIndustries: profile?.industries ?? [],
    jobFunction: formatRoles(profile?.jobFunction ?? []),
    yearsExperience: profile?.yearsExperience ?? 0,
    jobTitle: job?.title,
    jobCompany: job?.company,
  };
}

// Decorate raw jobs with match score, application, eligibility, and pay —
// ported verbatim from the Electron JobService.buildJobsWithMatch.
async function buildJobsWithMatch(): Promise<JobWithMatch[]> {
  const [profile, jobs, apps, fx] = await Promise.all([
    storage.getProfile(),
    storage.listJobs(),
    storage.listApplications(),
    storage.getFxRates(),
  ]);
  const appByJob = new Map(apps.map((a) => [a.jobId, a]));
  const liveRates = fx?.rates;
  const ctx = profile
    ? {
        baseCountry: (profile.baseCountry || profile.location || "").toLowerCase(),
        workAuthorizations: profile.workAuthorizations ?? [],
      }
    : null;

  return jobs.map((job) => {
    let eligibility: JobWithMatch["eligibility"] = null;
    if (ctx) {
      const facts = classifyEligibility(job.title, job.description, job.location, job.workModel);
      const assessment = assessEligibility(facts, ctx);
      eligibility = {
        verdict: assessment.verdict,
        scope: facts.scope,
        reason: assessment.reason,
        evidence: facts.evidence,
      };
    }
    const payInfo = parsePay(`${job.title}\n${job.description}`, liveRates);
    const payText = formatPay(payInfo);
    const pay = payText
      ? { text: payText, annualMinUsd: payInfo.annualMinUsd, fxApproximate: payInfo.fxApproximate }
      : null;
    return {
      job,
      match: profile ? scoreJob(profile, job) : null,
      application: appByJob.get(job.id) ?? null,
      eligibility,
      pay,
    };
  });
}

function notInPhase(feature: string): never {
  throw new Error(`${feature} isn't available in this build yet (coming in a later migration phase).`);
}

export const jobServiceWeb = {
  // ---- Profile ----
  getProfile: (): Promise<Profile | null> => storage.getProfile(),
  saveProfile: (p: Omit<Profile, "id">): Promise<Profile> => storage.saveProfile(p),
  async addSupplementaryFact(fact: string): Promise<Profile | null> {
    const trimmed = fact.trim();
    const profile = await storage.getProfile();
    if (!profile || !trimmed) return profile;
    if (profile.supplementaryFacts.includes(trimmed)) return profile;
    const { id: _id, ...rest } = profile;
    return storage.saveProfile({
      ...rest,
      supplementaryFacts: [...profile.supplementaryFacts, trimmed],
    });
  },
  async removeSupplementaryFact(fact: string): Promise<Profile | null> {
    const profile = await storage.getProfile();
    if (!profile) return null;
    const { id: _id, ...rest } = profile;
    return storage.saveProfile({
      ...rest,
      supplementaryFacts: profile.supplementaryFacts.filter((f) => f !== fact),
    });
  },

  // ---- Jobs ----
  listJobs: (): Promise<JobWithMatch[]> => buildJobsWithMatch(),
  listStatusHistory: () => storage.listStatusHistory(),

  // Refresh the feed: fetch FX (cached, non-fatal), then the user's enabled
  // sources (built-in providers + custom RSS/JSON), upsert, return counts.
  // Ported from the Electron JobService.refreshJobs.
  async refreshJobs(): Promise<{ added: number; total: number }> {
    try {
      const fx = await fetchFxRatesWeb();
      if (fx) await storage.saveFxRates(fx);
    } catch {
      // ignore — pay conversion falls back gracefully
    }
    const jobs: import("@shared/types").Job[] = [];
    const sources = (await storage.listJobSources()).filter((s) => s.enabled);
    const builtIn: BoardRef[] = sources
      .filter((s) => s.provider !== "custom")
      .map((s) => ({ provider: s.provider as BoardRef["provider"], board: s.board }));
    jobs.push(...(await fetchBoardsWeb(builtIn)));
    for (const s of sources) {
      if (s.provider === "custom" && s.custom) {
        try {
          jobs.push(...(await fetchCustomWeb(s.custom, s.board)));
        } catch (err) {
          console.error(`Custom source ${s.board} failed`, err);
        }
      }
    }
    const added = await storage.upsertJobs(jobs);
    const total = (await storage.listJobs()).length;
    return { added, total };
  },

  async getFxStatus(): Promise<{ date: string | null; fetchedAt: string | null } | null> {
    const fx = await storage.getFxRates();
    if (!fx) return null;
    return { date: fx.date, fetchedAt: fx.fetchedAt };
  },

  // ---- Add a job by link ----
  resolveJobLink: (url: string) => resolveJobLinkWeb(url),

  async addManualJob(input: {
    url: string;
    title: string;
    company: string;
    location: string;
    description: string;
  }): Promise<{ jobId: string; added: boolean }> {
    const { toJob } = await import("@shared/jobLink");
    const { parseWorkModel } = await import("@shared/parsers");
    const infer = (t: string): import("@shared/types").WorkModel => {
      const p = parseWorkModel(t);
      if (p !== "unknown") return p;
      return t.trim().length > 0 ? "onsite" : "unknown";
    };
    const job = toJob(
      {
        title: input.title.trim(),
        company: input.company.trim(),
        location: input.location.trim(),
        description: input.description.trim(),
        url: input.url.trim(),
        via: "json-ld",
      },
      infer,
    );
    const addedCount = await storage.upsertJobs([job]);
    return { jobId: job.id, added: addedCount > 0 };
  },

  async registerSiteAsSource(input: {
    url: string;
    label: string | null;
  }): Promise<{ added: boolean; error: string | null }> {
    let origin: string;
    let host: string;
    try {
      const u = new URL(input.url);
      origin = `${u.protocol}//${u.host}`;
      host = u.hostname.replace(/^www\./, "");
    } catch {
      return { added: false, error: "Invalid URL." };
    }
    await storage.addJobSource({
      provider: "custom",
      board: host,
      label: input.label ?? host,
      enabled: true,
      custom: { url: origin, format: "rss" },
    });
    return { added: true, error: null };
  },

  // ---- Applications ----
  async setApplicationStatus(
    jobId: string,
    status: ApplicationStatus,
    notes?: string,
  ): Promise<Application> {
    return storage.setApplicationStatus(jobId, status, notes);
  },
  setReminder: (jobId: string, reminderAt: string | null): Promise<Application> =>
    storage.setReminder(jobId, reminderAt),
  untrack: (jobId: string): Promise<void> => storage.deleteApplication(jobId),

  // ---- Saved searches (with match/new counts, ported from JobService) ----
  async listSavedSearches(): Promise<SavedSearchWithCount[]> {
    const [searches, decorated] = await Promise.all([
      storage.listSavedSearches(),
      buildJobsWithMatch(),
    ]);
    return searches.map((s) => {
      const matching = applyFilter(decorated, s.filter);
      const matchIds = matching.map((m) => m.job.id);
      const seen = new Set(s.lastSeenJobIds);
      const newCount = matchIds.filter((id) => !seen.has(id)).length;
      return { ...s, matchCount: matching.length, newCount };
    });
  },
  createSavedSearch: (name: string, filter: JobFilter, alert: boolean): Promise<SavedSearch> =>
    storage.createSavedSearch(name, filter, alert),
  deleteSavedSearch: (id: number): Promise<void> => storage.deleteSavedSearch(id),
  async markSavedSearchSeen(id: number): Promise<void> {
    const decorated = await buildJobsWithMatch();
    const searches = await storage.listSavedSearches();
    const s = searches.find((x) => x.id === id);
    if (!s) return;
    const ids = applyFilter(decorated, s.filter).map((m) => m.job.id);
    await storage.updateSavedSearchSeen(id, ids);
  },

  // ---- Resume (analysis is pure; import is a file dialog → later phase) ----
  getResume: (): Promise<Resume | null> => storage.getResume(),

  // ---- Contacts (ranking is pure; CSV import via dialog in filesClient) ----
  listContacts: () => storage.listContacts(),
  deleteContact: (id: number) => storage.deleteContact(id),
  clearContacts: () => storage.clearContacts(),
  async importContactsFromText(
    csvText: string,
    mode: "replace" | "merge",
  ): Promise<import("@shared/contacts").ContactImportResult & { stored: number }> {
    const { parseLinkedInCsv } = await import("@shared/contacts");
    const parsed = parseLinkedInCsv(csvText);
    const stored =
      mode === "replace"
        ? await storage.replaceContacts(parsed.contacts)
        : await storage.addContacts(parsed.contacts);
    return { ...parsed, stored };
  },

  // ---- Job sources ----
  listJobSources: (): Promise<JobSourceDTO[]> =>
    storage.listJobSources() as unknown as Promise<JobSourceDTO[]>,
  addJobSource: (source: {
    provider: string;
    board: string;
    label: string | null;
    enabled: boolean;
    custom?: import("@shared/types").CustomSourceConfigDTO | null;
  }): Promise<JobSourceDTO> =>
    storage.addJobSource(source as never) as unknown as Promise<JobSourceDTO>,
  deleteJobSource: (id: number): Promise<void> => storage.deleteJobSource(id),

  // ---- AI config (key lives in the OS vault via Rust; never returned) ----
  async getAiConfig(): Promise<AiConfigPublic> {
    const [row, hasKey] = await Promise.all([storage.getAiConfig(), aiHasKey()]);
    return { ...row, hasKey };
  },
  async setAiConfig(config: AiConfigInput): Promise<AiConfigPublic> {
    await storage.saveAiConfig(config.provider, config.model ?? null, config.baseUrl ?? null);
    if (typeof config.apiKey === "string") {
      if (config.apiKey.length > 0) await aiStoreKey(config.apiKey);
      else await aiClearKey();
    }
    const [row, hasKey] = await Promise.all([storage.getAiConfig(), aiHasKey()]);
    return { ...row, hasKey };
  },

  // ---- AI documents (truth-gated; ported from the Electron JobService) ----
  async generateCoverLetter(jobId: string, gapFacts?: string[]): Promise<AiResult> {
    const resume = await storage.getResume();
    const job = (await storage.listJobs()).find((j) => j.id === jobId);
    const cfg = await storage.getAiConfig();
    if (!job) return { ok: false, usedProvider: cfg.provider, text: "Job not found." };
    const profile = await storage.getProfile();
    const saved = (profile?.supplementaryFacts ?? []).filter((f) => f.trim());
    const extra = [...saved, ...(gapFacts ?? []).filter((f) => f.trim())];
    const system =
      "You help write honest, concise cover letters. Use only facts present " +
      "in the candidate's resume and the candidate-provided facts. Do not " +
      "invent experience, titles, skills, numbers, metrics, employers, or dates beyond what is given.";
    const user =
      `Job: ${job.title} at ${job.company}\n\n` +
      `Job description:\n${job.description.slice(0, 2000)}\n\n` +
      `Candidate resume:\n${resume?.text.slice(0, 4000) ?? "(no resume imported)"}\n\n` +
      (extra.length
        ? `Additional facts the candidate provided (TRUE — you may use these):\n- ${extra.join("\n- ")}\n\n`
        : "") +
      "Write a short cover letter using only truthful details from the resume and the candidate-provided facts.";
    const result = await chat({ provider: cfg.provider, model: cfg.model, baseUrl: cfg.baseUrl, system, user });
    if (result.ok && result.text) {
      const sources = await truthSources(jobId, extra);
      if (sources) {
        const check = checkTruth(result.text, sources);
        if (!check.ok) return { ...result, truthViolations: check.violations };
      }
    }
    return { ...result, truthViolations: [] };
  },

  async tailorResumeWithAi(jobId: string, gapFacts?: string[]): Promise<AiResult> {
    const resume = await storage.getResume();
    const job = (await storage.listJobs()).find((j) => j.id === jobId);
    const cfg = await storage.getAiConfig();
    if (!job) return { ok: false, usedProvider: cfg.provider, text: "Job not found." };
    if (!resume || !resume.text.trim()) {
      return {
        ok: false,
        usedProvider: cfg.provider,
        text: "Import your resume first (Resume tab) — tailoring rewrites your real resume, it won't invent one.",
      };
    }
    const profile = await storage.getProfile();
    const saved = (profile?.supplementaryFacts ?? []).filter((f) => f.trim());
    const extra = [...saved, ...(gapFacts ?? []).filter((f) => f.trim())];
    const system =
      "You tailor a candidate's EXISTING resume to a specific job. You may " +
      "reword, reorder, reframe, and write a short tailored summary so the " +
      "resume reads as a strong fit for THIS role, mirroring the job's " +
      "language. CRITICAL: use ONLY facts present in the candidate's resume " +
      "and the candidate-provided facts. Do NOT invent or imply experience, " +
      "skills, tools, employers, titles, dates, numbers, or metrics that are " +
      "not already there — rephrasing real experience is fine, fabricating is " +
      "not. If the role needs something the candidate lacks, DO NOT add it; " +
      "leave it out. Output a clean, ready-to-use resume in plain text.";
    const user =
      `Target job: ${job.title} at ${job.company}\n\n` +
      `Job description:\n${job.description.slice(0, 2500)}\n\n` +
      `Candidate's current resume:\n${resume.text.slice(0, 5000)}\n\n` +
      (extra.length
        ? `Additional TRUE facts the candidate provided (you may use these):\n- ${extra.join("\n- ")}\n\n`
        : "") +
      "Rewrite the resume tailored to this job, using only the candidate's real experience and the provided facts. Reword to fit the role; invent nothing.";
    const result = await chat({ provider: cfg.provider, model: cfg.model, baseUrl: cfg.baseUrl, system, user });
    if (result.ok && result.text) {
      const sources = await truthSources(jobId, extra);
      if (sources) {
        const check = checkTruth(result.text, sources);
        if (!check.ok) return { ...result, truthViolations: check.violations };
      }
    }
    return { ...result, truthViolations: [] };
  },

  async prepInterview(jobId: string): Promise<InterviewPrep | null> {
    const cfg = await storage.getAiConfig();
    const job = (await storage.listJobs()).find((j) => j.id === jobId);
    if (!job) return null;
    const base: InterviewPrep = {
      jobId,
      title: job.title,
      company: job.company,
      questions: [],
      talkingPoints: [],
      usedProvider: cfg.provider,
    };
    if (cfg.provider === "none") {
      return { ...base, error: "No AI provider is configured. Add one in Settings to generate interview prep." };
    }
    const [profile, resume] = await Promise.all([storage.getProfile(), storage.getResume()]);
    const system =
      "You are an interview coach. Given a job posting and a candidate's " +
      "resume, produce likely interview questions and honest talking points. " +
      "Talking points must use ONLY facts present in the resume/profile — do " +
      "NOT invent experience, numbers, employers, or skills. Respond with " +
      "STRICT JSON only, no prose, in this shape: " +
      '{"questions":[{"kind":"behavioral|technical|role-specific|about-you","question":"...","rationale":"why it is likely for THIS role"}],' +
      '"talkingPoints":["short honest point grounded in the resume"]}. ' +
      "Provide 6-10 questions and 3-6 talking points.";
    const user =
      `Job: ${job.title} at ${job.company}\n` +
      `Location/model: ${job.location} (${job.workModel})\n\n` +
      `Job description:\n${job.description.slice(0, 2500)}\n\n` +
      `Candidate target role(s): ${formatRoles(profile?.jobFunction ?? []) || "(unspecified)"}\n` +
      `Candidate resume:\n${resume?.text.slice(0, 3500) ?? "(no resume imported)"}`;
    const result = await chat({ provider: cfg.provider, model: cfg.model, baseUrl: cfg.baseUrl, system, user });
    if (!result.ok) return { ...base, error: result.text || "The AI request failed." };
    const { parseInterviewJson } = await import("@shared/interviewParse");
    const parsed = parseInterviewJson(result.text);
    if (!parsed) {
      return { ...base, error: "Couldn't parse the AI response into prep questions. Try regenerating." };
    }
    let truthViolations: InterviewPrep["truthViolations"] = [];
    const sources = await truthSources(jobId);
    if (sources && parsed.talkingPoints.length) {
      const check = checkTruth(parsed.talkingPoints.join("\n"), sources);
      if (!check.ok) truthViolations = check.violations;
    }
    return { ...base, questions: parsed.questions, talkingPoints: parsed.talkingPoints, truthViolations };
  },

  async draftOutreach(contactId: number): Promise<AiResult> {
    const cfg = await storage.getAiConfig();
    const contacts = await storage.listContacts();
    const contact = contacts.find((c) => c.id === contactId);
    if (!contact) return { ok: false, usedProvider: cfg.provider, text: "Contact not found." };
    const [profile, resume] = await Promise.all([storage.getProfile(), storage.getResume()]);
    const { displayName } = await import("@shared/contacts");
    const name = displayName(contact);
    const system =
      "You write brief, warm, professional LinkedIn outreach messages for a " +
      "job seeker. Keep it under 90 words. Use ONLY facts from the sender's " +
      "resume and profile. Do NOT invent a shared history, mutual connections, " +
      "past conversations, companies, or credentials. If you don't know how " +
      "they're connected, keep it general and honest.";
    const user =
      `Recipient: ${name}` +
      (contact.position ? `, ${contact.position}` : "") +
      (contact.company ? ` at ${contact.company}` : "") +
      `.\n\n` +
      `Sender's target role(s): ${formatRoles(profile?.jobFunction ?? []) || "(unspecified)"}\n` +
      `Sender's resume:\n${resume?.text.slice(0, 2500) ?? "(no resume imported)"}\n\n` +
      "Write a short outreach message asking to connect about opportunities, referencing only truthful details about the sender.";
    const result = await chat({ provider: cfg.provider, model: cfg.model, baseUrl: cfg.baseUrl, system, user });
    if (result.ok && result.text) {
      const sources = await truthSources();
      if (sources) {
        const withRecipient: TruthSources = {
          ...sources,
          jobTitle: [contact.position, name].filter(Boolean).join(" "),
          jobCompany: contact.company,
        };
        const check = checkTruth(result.text, withRecipient);
        if (!check.ok) return { ...result, truthViolations: check.violations };
      }
    }
    return { ...result, truthViolations: [] };
  },

  async askAssistant(question: string): Promise<AiResult> {
    const cfg = await storage.getAiConfig();
    const resume = await storage.getResume();
    const jobs = (await buildJobsWithMatch()).slice(0, 30);
    const context = jobs
      .map((j) => `- ${j.job.title} @ ${j.job.company} (${j.match?.percent ?? "?"}% match)`)
      .join("\n");
    const system =
      "You are a job-search assistant. Answer only from the provided jobs " +
      "and resume. If something is not in the context, say so. Never invent facts.";
    const user =
      `My jobs:\n${context}\n\n` +
      `My resume:\n${resume?.text.slice(0, 3000) ?? "(none)"}\n\n` +
      `Question: ${question}`;
    const result = await chat({ provider: cfg.provider, model: cfg.model, baseUrl: cfg.baseUrl, system, user });
    if (result.ok && result.text) {
      const sources = await truthSources();
      if (sources) {
        const check = checkTruth(result.text, sources);
        if (!check.ok) return { ...result, truthViolations: check.violations };
      }
    }
    return { ...result, truthViolations: [] };
  },

  // ---- Deferred to later phases ----
  notInPhase,
};

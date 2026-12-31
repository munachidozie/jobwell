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
import type {
  AiConfigInput,
  AiResult,
  BoardRef,
  InterviewPrep,
  MockInterviewSetup,
  MockInterviewStep,
  MockTurn,
  ProfileSuggestion,
} from "@shared/types";
import { TauriStorage } from "./storageClient";
import { fetchBoardsWeb, fetchCustomWeb, fetchFxRatesWeb } from "./scrapersWeb";
import { resolveJobLinkWeb } from "./jobLinkWeb";
import { aiClearKey, aiHasKey, aiStoreKey, chat } from "./aiClient";

const storage = new TauriStorage();

// Render a profile's structured education/work history into plain text, so it
// contributes to the truth-gate source pool and AI context — part of the
// collated picture of the user.
function renderStructuredProfile(p: Profile): string {
  const lines: string[] = [];
  if (p.fullName) lines.push(p.fullName);
  for (const w of p.workExperience ?? []) {
    const span = [w.startDate, w.endDate || "present"].filter(Boolean).join("–");
    lines.push(`${w.title} at ${w.company} (${span}). ${w.description ?? ""}`.trim());
  }
  for (const e of p.education ?? []) {
    const span = [e.startDate, e.endDate || "present"].filter(Boolean).join("–");
    lines.push(`${e.degree} — ${e.school} (${span})`.trim());
  }
  return lines.join("\n");
}

// Build the truth-gate allowed-fact set from the user's real data (+ any
// gap-fill facts they typed). Ported from the Electron JobService.truthSources.
async function truthSources(
  jobId?: string,
  extraFacts?: string[],
): Promise<TruthSources | null> {
  // Use the COMBINED text of all resumes — the collated picture of the user —
  // so a fact present in ANY resume is accepted by the truth gate.
  const [profile, combined] = await Promise.all([
    storage.getProfile(),
    storage.combinedResumeText(),
  ]);
  if (!profile && !combined && !(extraFacts && extraFacts.length)) return null;
  const job = jobId ? (await storage.listJobs()).find((j) => j.id === jobId) : undefined;
  const saved = profile?.supplementaryFacts ?? [];
  // Render the structured education/work history into text so it counts as a
  // truth-gate source too (part of the collated picture of the user).
  const structured = profile ? renderStructuredProfile(profile) : "";
  const allExtra = [...saved, ...(extraFacts ?? [])].filter((f) => f.trim()).join("\n");
  return {
    resumeText: `${combined}${structured ? `\n${structured}` : ""}${allExtra ? `\n${allExtra}` : ""}`,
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

  // ---- Resumes (multiple; text collated into one profile picture) ----
  getResume: (): Promise<Resume | null> => storage.getResume(),
  listResumes: (): Promise<Resume[]> => storage.listResumes(),
  deleteResume: (id: number): Promise<void> => storage.deleteResume(id),

  // Read across ALL resumes and SUGGEST profile fields — personal details,
  // education, work experience, skills, and target job functions. Opt-in and
  // non-destructive: it returns suggestions the user reviews and confirms; it
  // never writes to the profile itself, and the truth gate still governs
  // anything the AI later uses. Honest by design (extract only, never invent).
  async suggestProfileFromResumes(): Promise<ProfileSuggestion> {
    const empty: ProfileSuggestion = {
      ok: false,
      fullName: "",
      location: "",
      skills: [],
      jobFunctions: [],
      education: [],
      workExperience: [],
    };
    const cfg = await storage.getAiConfig();
    if (cfg.provider === "none") {
      return { ...empty, error: "Configure an AI provider in Settings to use suggestions." };
    }
    const combined = await storage.combinedResumeText();
    if (!combined.trim()) {
      return { ...empty, error: "Import at least one resume first." };
    }
    const system =
      "You extract a candidate's profile from their resume text. Use ONLY what " +
      "is clearly stated — never invent or infer details not in the text. " +
      "Respond with STRICT JSON only, no prose, in this exact shape: " +
      '{"fullName":"","location":"","skills":["..."],"jobFunctions":["..."],' +
      '"education":[{"school":"","degree":"","startDate":"","endDate":""}],' +
      '"workExperience":[{"company":"","title":"","startDate":"","endDate":"","description":""}]}. ' +
      "fullName/location only if clearly present (else empty string). Skills are " +
      "short keywords; jobFunctions are role titles (max 6). Dates as written " +
      "(empty endDate means current). Omit anything not in the text.";
    const user = `Resume text (may be several resumes combined):\n${combined.slice(0, 10000)}`;
    const result = await chat({ provider: cfg.provider, model: cfg.model, baseUrl: cfg.baseUrl, system, user });
    if (!result.ok) {
      return { ...empty, error: result.text || "The AI request failed." };
    }
    try {
      const start = result.text.indexOf("{");
      const end = result.text.lastIndexOf("}");
      if (start === -1 || end === -1) throw new Error("no json");
      const obj = JSON.parse(result.text.slice(start, end + 1));
      const strArr = (v: unknown): string[] =>
        Array.isArray(v)
          ? v.filter((x: unknown): x is string => typeof x === "string").map((x) => x.trim()).filter(Boolean)
          : [];
      const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
      const education = Array.isArray(obj.education)
        ? obj.education
            .map((e: Record<string, unknown>) => ({
              school: str(e?.school),
              degree: str(e?.degree),
              startDate: str(e?.startDate),
              endDate: str(e?.endDate),
            }))
            .filter((e: { school: string }) => e.school)
        : [];
      const workExperience = Array.isArray(obj.workExperience)
        ? obj.workExperience
            .map((w: Record<string, unknown>) => ({
              company: str(w?.company),
              title: str(w?.title),
              startDate: str(w?.startDate),
              endDate: str(w?.endDate),
              description: str(w?.description),
            }))
            .filter((w: { company: string; title: string }) => w.company || w.title)
        : [];
      // De-dupe within the suggestion (several resumes repeat the same school,
      // job, skill). Case-insensitive on identifying fields.
      const dedupeStr = (arr: string[]) => {
        const seen = new Set<string>();
        return arr.filter((x) => {
          const k = x.toLowerCase();
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
      };
      const dedupeBy = <T,>(arr: T[], keyOf: (x: T) => string) => {
        const seen = new Set<string>();
        return arr.filter((x) => {
          const k = keyOf(x);
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
      };
      const skills = dedupeStr(strArr(obj.skills));
      const jobFunctions = dedupeStr(strArr(obj.jobFunctions));
      const fullName = str(obj.fullName);
      const location = str(obj.location);
      if (!fullName && !location && skills.length === 0 && jobFunctions.length === 0 && education.length === 0 && workExperience.length === 0) {
        return { ...empty, error: "No suggestions could be parsed. Try regenerating." };
      }
      return {
        ok: true,
        fullName,
        location,
        skills,
        jobFunctions,
        education: dedupeBy(education, (e) => `${e.school.toLowerCase()}|${e.degree.toLowerCase()}`),
        workExperience: dedupeBy(workExperience, (w) => `${w.company.toLowerCase()}|${w.title.toLowerCase()}`),
      };
    } catch {
      return { ...empty, error: "Couldn't parse the AI response. Try regenerating." };
    }
  },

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
    const combined = await storage.combinedResumeText();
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
      `Candidate resume:\n${combined.slice(0, 4000) || "(no resume imported)"}\n\n` +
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
    const combined = await storage.combinedResumeText();
    const job = (await storage.listJobs()).find((j) => j.id === jobId);
    const cfg = await storage.getAiConfig();
    if (!job) return { ok: false, usedProvider: cfg.provider, text: "Job not found." };
    if (!combined.trim()) {
      return {
        ok: false,
        usedProvider: cfg.provider,
        text: "Import a resume first (Resume tab) — tailoring rewrites your real experience, it won't invent one.",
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
      `Candidate's current resume(s):\n${combined.slice(0, 5000)}\n\n` +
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
    const [profile, combined] = await Promise.all([
      storage.getProfile(),
      storage.combinedResumeText(),
    ]);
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
      `Candidate resume:\n${combined.slice(0, 3500) || "(no resume imported)"}`;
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

  async mockInterviewTurn(
    setup: MockInterviewSetup,
    transcript: MockTurn[],
  ): Promise<MockInterviewStep> {
    const cfg = await storage.getAiConfig();
    const base: MockInterviewStep = {
      ok: false,
      done: false,
      questionNumber: 0,
      question: "",
      usedProvider: cfg.provider,
    };
    if (cfg.provider === "none") {
      return {
        ...base,
        error:
          "No AI provider is configured. Add one in Settings to run a mock interview.",
      };
    }

    // Context: resume + target, plus the real posting when based on a job.
    const [profile, combined] = await Promise.all([
      storage.getProfile(),
      storage.combinedResumeText(),
    ]);
    const job = setup.jobId
      ? (await storage.listJobs()).find((j) => j.id === setup.jobId)
      : undefined;

    const total = setup.totalQuestions > 0 ? setup.totalQuestions : 5;
    // How many questions the interviewer has already asked.
    const asked = transcript.filter((t) => t.role === "interviewer").length;
    const answered = transcript.filter((t) => t.role === "candidate").length;
    const focusLine =
      setup.focus === "behavioral"
        ? "Ask behavioral/situational questions (STAR-style)."
        : setup.focus === "technical"
          ? "Ask technical questions appropriate to the role."
          : "Mix behavioral and technical questions.";

    const system =
      "You are a professional interviewer running a realistic but supportive " +
      "mock interview. Ask ONE question at a time. On each turn after the " +
      "first, give one or two sentences of brief, honest feedback on the " +
      "candidate's last answer, then ask the next question. " +
      `${focusLine} Plan for ${total} questions total. ` +
      "When feedback or examples reference the candidate's background, use " +
      "ONLY facts present in their resume/profile — never invent experience, " +
      "employers, numbers, or skills. " +
      "Respond with STRICT JSON only, no prose or markdown. " +
      "To continue: {\"done\":false,\"question\":\"<optional brief feedback> <the next question>\"}. " +
      "After the final question has been answered: {\"done\":true,\"summary\":" +
      "{\"strengths\":[\"...\"],\"improvements\":[\"...\"],\"talkingPoints\":" +
      "[\"STAR-style point grounded ONLY in the resume\"]}}. " +
      "Provide 2-4 strengths, 2-4 improvements, and 2-4 talking points in the summary.";

    const transcriptText =
      transcript.length === 0
        ? "(no questions asked yet — ask the first question)"
        : transcript
            .map(
              (t) =>
                `${t.role === "interviewer" ? "Interviewer" : "Candidate"}: ${t.text}`,
            )
            .join("\n");

    const user =
      `Role being interviewed for: ${setup.role}` +
      (setup.company ? ` at ${setup.company}` : "") +
      `\nQuestions asked so far: ${asked} of ${total}; answers given: ${answered}.\n` +
      (job
        ? `\nJob posting:\n${job.description.slice(0, 2000)}\n`
        : "") +
      `\nCandidate target role(s): ${formatRoles(profile?.jobFunction ?? []) || "(unspecified)"}\n` +
      `Candidate resume:\n${combined.slice(0, 3000) || "(no resume imported)"}\n\n` +
      `Transcript so far:\n${transcriptText}\n\n` +
      (asked >= total
        ? "The candidate has answered the final question. Produce the summary (done=true)."
        : "Give feedback on the last answer (if any) and ask the next question (done=false).");

    const result = await chat({
      provider: cfg.provider,
      model: cfg.model,
      baseUrl: cfg.baseUrl,
      system,
      user,
    });
    if (!result.ok) {
      return { ...base, error: result.text || "The AI request failed." };
    }

    const { parseMockStep } = await import("@shared/interviewParse");
    const parsed = parseMockStep(result.text);
    if (!parsed) {
      return {
        ...base,
        error:
          "Couldn't parse the AI response. Try sending your answer again.",
      };
    }

    // Truth-gate the AI's text (its feedback + talking points) against the
    // candidate's real resume/profile, same guarantee as cover letters.
    const sources = await truthSources(setup.jobId);
    const checkTarget = parsed.done
      ? [
          ...(parsed.summary?.strengths ?? []),
          ...(parsed.summary?.improvements ?? []),
          ...(parsed.summary?.talkingPoints ?? []),
        ].join("\n")
      : parsed.question;
    let truthViolations: MockInterviewStep["truthViolations"] = [];
    if (sources && checkTarget.trim()) {
      const check = checkTruth(checkTarget, sources);
      if (!check.ok) truthViolations = check.violations;
    }

    return {
      ok: true,
      done: parsed.done,
      questionNumber: parsed.done ? asked : asked + 1,
      question: parsed.question,
      summary: parsed.summary,
      usedProvider: cfg.provider,
      truthViolations,
    };
  },

  async draftOutreach(contactId: number): Promise<AiResult> {
    const cfg = await storage.getAiConfig();
    const contacts = await storage.listContacts();
    const contact = contacts.find((c) => c.id === contactId);
    if (!contact) return { ok: false, usedProvider: cfg.provider, text: "Contact not found." };
    const [profile, combined] = await Promise.all([
      storage.getProfile(),
      storage.combinedResumeText(),
    ]);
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
      `Sender's resume:\n${combined.slice(0, 2500) || "(no resume imported)"}\n\n` +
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
    const combined = await storage.combinedResumeText();
    const jobs = (await buildJobsWithMatch()).slice(0, 30);
    const context = jobs
      .map((j) => `- ${j.job.title} @ ${j.job.company} (${j.match?.percent ?? "?"}% match)`)
      .join("\n");
    const system =
      "You are a job-search assistant. Answer only from the provided jobs " +
      "and resume. If something is not in the context, say so. Never invent facts.";
    const user =
      `My jobs:\n${context}\n\n` +
      `My resume:\n${combined.slice(0, 3000) || "(none)"}\n\n` +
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

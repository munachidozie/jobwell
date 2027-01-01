# JobWell


JobWell is a privacy-first, offline-capable job-search assistant built as a [Tauri](https://tauri.app) desktop application (a migration from an earlier Electron build). It aggregates job postings from ATS boards (Greenhouse, Lever, Ashby, Workable, Recruitee) and global remote feeds (RemoteOK, Remotive, Himalayas, Arbeitnow, We Work Remotely, Jobicy, Working Nomads, NoDesk), plus user-configured RSS/JSON sources.

The app is organized around four pillars:

1. **Discovery** — fetch and de-duplicate jobs, resolve jobs by URL, and add manual entries.
2. **Eligibility** — classify each posting's remote scope (worldwide / region / country / onsite) and compute a verdict relative to the user's base country and work authorizations. This is the core signal for location-constrained seekers.
3. **Tracking & Analytics** — track applications, record status history, and compute a pipeline funnel and per-stage durations.
4. **AI assistance with a truth gate** — generate cover letters, tailored resumes, interview prep, mock interviews, outreach, and assistant answers, all validated by a pure `checkTruth` gate that rejects fabricated numbers, skills, years, and employers.

**Architecture in one paragraph.** Business logic lives in portable, pure TypeScript under `src/shared/` (match scoring, eligibility, pay parsing, filtering, truth gate, parsers, ranking, etc.), unit-tested with Vitest. The renderer (`src/renderer/`) contains a Tauri bridge (`window.jobwell`) that implements the `JobWellApi` interface. All I/O — SQLite persistence, HTTP fetching, AI chat, file dialogs, encrypted backups, and cloud-sync file operations — is delegated to Rust commands in `src-tauri/`. API keys and sync passphrases live in the OS secret store (Windows Credential Manager, macOS Keychain, libsecret) and never cross into the webview.

---

## Table of Contents

- [Installation](#installation)
- [Usage](#usage)
- [API Reference](#api-reference)
  - [Domain types](#domain-types)
  - [Shared pure logic](#shared-pure-logic)
  - [Frontend bridge (renderer)](#frontend-bridge-renderer)
  - [Rust backend (Tauri)](#rust-backend-tauri)
- [Contributing](#contributing)
- [License](#license)

---

## Installation

### Prerequisites

| Tool | Purpose |
| --- | --- |
| Node.js ≥ 18 | Building the renderer and running Vitest |
| Rust (stable) + Cargo | Building the Tauri backend |
| Tauri CLI | `npm install -g @tauri-apps/cli` (or use the local dev dependency) |
| Platform toolchain | On Linux: `libwebkit2gtk-4.1`, `libssl-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`, `patchelf`. On macOS: Xcode command-line tools. On Windows: WebView2 + MSVC build tools. |

### JavaScript dependencies

Installed from the project root (a `package.json` is present but not shown in this source dump). Expected direct dependencies, inferred from imports:

- **Runtime:** `react`, `react-dom`, `@tauri-apps/api`, `@tauri-apps/plugin-dialog`, `@tauri-apps/plugin-fs`, `@tauri-apps/plugin-opener`
- **Build:** `vite`, `@vitejs/plugin-react`, `typescript`
- **Test:** `vitest`

```bash
npm install
```

### Rust dependencies

Declared in `src-tauri/Cargo.toml` (not shown). Inferred from `use` statements:

- `tauri`, `tauri-build`, `tauri-plugin-dialog`, `tauri-plugin-fs`, `tauri-plugin-opener`
- `rusqlite` (SQLite; bundled feature recommended)
- `reqwest` (blocking, `json` feature)
- `serde`, `serde_json`
- `keyring` (OS secret store)
- `aes-gcm`, `scrypt`, `base64`, `rand` (encrypted backup crypto)
- `pdf-extract` (PDF text extraction)
- `zip` (DOCX text extraction)
- `unicode-normalization` (planned; see `crypto_backup.rs`)

```bash
cd src-tauri
cargo fetch
```

### Verification

```bash
npm test              # Vitest — runs src/shared/**/*.test.ts
cd src-tauri && cargo test   # Rust unit tests (crypto, http, resume, storage, sync)
```

---

## Usage

### Development

```bash
npm run tauri dev
```

This starts the Vite dev server on **`http://localhost:5273`** (fixed via `strictPort: true`) and launches the Tauri window, which loads the renderer from that URL. The Vite config sets `root: src/renderer`, `base: "./"`, and the alias `@shared → src/shared`.

### Production build

```bash
npm run tauri build
```

- Vite builds the renderer to `dist/renderer` (with `base: "./"` so `file://` loading works).
- Tauri bundles the Rust binary plus the renderer into a platform installer.

### Renderer entry points

- **`src-tauri/src/main.rs`** — thin binary shim; calls `jobwell_lib::run()`.
- **`src-tauri/src/lib.rs`** — Tauri application setup: opens the SQLite DB in the OS app-data directory, registers plugins (dialog, fs, opener), and installs all `#[tauri::command]` handlers.
- **`src/renderer/bridge/tauriBridge.ts`** — `createTauriBridge()` returns an object implementing `JobWellApi`; the renderer attaches it to `window.jobwell` (typed in `src/renderer/global.d.ts`).

### Configuration & first run

1. **Profile** — set base country, work authorizations, target job function(s), skills, level, industries. Eligibility and match scoring depend on these.
2. **Job sources** — add employer boards (Greenhouse/Lever/etc. slugs) or global feeds, plus optional custom RSS/JSON sources.
3. **Resumes** — import `.pdf`, `.docx`, `.txt`, or `.md`. Multiple resumes are pooled into one collated profile picture used by the truth gate and AI.
4. **AI provider** (optional) — configure Ollama, LM Studio, OpenAI, DeepSeek, or Anthropic. The API key is stored in the OS vault; local providers (Ollama, LM Studio) require no key.
5. **Cloud sync** (optional) — pick a folder inside your Dropbox/Drive/iCloud and set a passphrase; other devices read the same encrypted backup.

### Documented limitations (as of this build)

- **Document export** is `.txt` only. PDF/DOCX generation relied on Node libraries that don't run in the webview. `exportDocument` writes a `.txt` file regardless of the requested format; rich formats are a follow-up (Rust crates or a sidecar).
- **PDF resume import** works only if the PDF has a text layer. Scanned/image-only PDFs return an explicit error.
- **Never-contact hosts** — LinkedIn, Indeed, Glassdoor, ZipRecruiter, and Monster are hard-refused by both the TS `crawlPolicy` and the Rust `http_get` (defense in depth). These are not scrapable; use the "add by link" flow for manual entry, or import the LinkedIn data export CSVs (Profile/Positions/Education/Skills, Connections).
- **robots.txt** is honored for generic page fetches and custom sources; ATS/aggregator providers are on the allow list.

---

## API Reference

### Domain types

#### `src/shared/types.ts`

The single source of truth for renderer-facing domain types. Highlights:

| Type | Purpose |
| --- | --- |
| `Job` | A normalized posting: `id` (`${provider}:${board}:${externalId}`), `provider`, `board`, `company`, `title`, `location`, `workModel`, `url`, `postedAt`, `description`, `fetchedAt`. |
| `Profile` | Single-row profile: `jobFunction: string[]` (multi-role, best-match scoring), `level`, `location`, `skills`, `industries`, `yearsExperience`, `baseCountry`, `workAuthorizations`, `supplementaryFacts`, plus structured `fullName`, `linkedinUrl`, `education`, `workExperience`. |
| `JobWithMatch` | A `Job` decorated with `match: MatchScore`, `application`, `eligibility: EligibilityInfo`, `pay: PayDisplay`. |
| `MatchScore` | `{ jobId, percent (0..100), band ("Strong"|"Good"|"Fair"|"Weak"), reasons[] }`. Every point is explained. |
| `EligibilityInfo` | `{ verdict, scope, reason, evidence[] }`. Verdicts: `eligible`, `eligible-with-sponsorship`, `likely-ineligible`, `unclear`. |
| `ApplicationStatus` | `"Applied" | "Interviewing" | "Offer" | "Rejected" | "Archived"`. |
| `JobFilter` | `{ text?, location?, workModels?, providers?, minMatchPercent?, postedWithinDays?, onlyEligible?, onlySponsorship?, minAnnualUsd? }`. |
| `BoardProvider` | `"greenhouse" | "lever" | "ashby" | "workable" | "recruitee" | "remoteok" | "remotive" | "himalayas" | "arbeitnow" | "weworkremotely" | "jobicy" | "workingnomads" | "nodesk" | "custom"`. |
| `JobWellApi` | The full bridge interface exposed to the renderer as `window.jobwell`. |
| `AiProvider` | `"none" | "ollama" | "lmstudio" | "openai" | "anthropic" | "deepseek"`. |
| `AiResult` | `{ ok, text, usedProvider, truthViolations? }`. |
| `InterviewPrep`, `MockInterviewStep`, `MockInterviewSetup`, `MockTurn` | Interview prep and interactive mock-interview shapes. |
| `ProfileSuggestion` | Returned by `suggestProfileFromResumes` — suggestions only, never auto-applied. |
| `ResumeAnalysis`, `TailorResult` | Resume analysis and truthful tailoring results. |

#### `src/shared/storage.ts`

The **`Storage`** interface is the contract every persistence backend implements. Domain logic (the frontend `jobServiceWeb`) depends only on this interface. Also declares:

- `StatusHistoryEntry` — `{ jobId, status, changedAt }` (append-only transition log).
- `FxRates` — `{ base: "USD", rates: Record<string, number>, fetchedAt, date }`.
- `StoredJobSource` — `{ id, provider, board, label, enabled, custom? }`.
- `CustomSourceConfig` — `{ url, format: "rss"|"json", mapping?, defaultWorkModel? }` with `CustomJsonMapping` dot-paths (`itemsPath`, `title`, `company?`, `location?`, `url?`, `description?`, `postedAt?`, `id?`).
- `ExportBundle` — versioned (`EXPORT_SCHEMA_VERSION = 2`) portable snapshot: profile, jobs, applications, saved searches, resume, aiConfig (no key), jobSources, contacts. v1 bundles without `contacts` are tolerated.
- `ImportMode` — `"merge" | "replace"`; `ImportSummary` reports counts and notes.

---

### Shared pure logic

All modules below are deterministic and network-free, which is why they are unit-testable and reusable across desktop/web/server.

#### `src/shared/matching.ts` — Job match scoring

**Weights:** role 30, skills 35, level 20, industry 15 (sum = 100). Same `(profile, job)` always yields the same score, and every point is explained in `reasons`.

- **`scoreJob(profile: Profile, job: Job): MatchScore`** — Computes a `percent` (0..100) and a `band` (`>=80 Strong`, `>=60 Good`, `>=40 Fair`, else `Weak`).
  - *Role* — best-match across all `profile.jobFunction` entries via `roleSimilarity` (so adding roles never dilutes a strong match).
  - *Skills* — synonym-aware via `mentionsRelated` (react credits "frontend", k8s credits "kubernetes").
  - *Level* — from `inferLevelFromTitle`, penalized by distance on `LEVEL_ORDER`; neutral when unknown.
  - *Industry* — substring match in `company + description`; neutral when `profile.industries` is empty.
- **`inferLevelFromTitle(title: string): JobLevel`** — Maps "Senior", "Staff", "Intern", "Junior", "Lead", "Mid" to `JobLevel`.

```ts
import { scoreJob } from "@shared/matching";

const score = scoreJob(profile, job);
// { jobId: "...", percent: 86, band: "Strong", reasons: [
//   { factor: "role", points: 30, weight: 30, detail: "Title strongly matches your function (Software Engineer)." },
//   { factor: "skills", points: 35, weight: 35, detail: "Matched 4/4 skills (incl. related terms): typescript, react, node, sql." },
//   ...
// ]}
```

#### `src/shared/eligibility.ts` — "Can I take this job?"

**Key concept.** Classification separates the *work arrangement* (title + structured location — authoritative) from *description* copy. Marketing text ("our global team works anywhere") cannot make an onsite San Francisco role appear worldwide-remote.

- **`classifyEligibility(title, description, location, knownWorkModel?): EligibilityFacts`** — Returns `{ scope, locations[], sponsorshipOffered, countryLocked, evidence[] }`. `scope` is one of `worldwide | region | country | onsite | unknown`. `knownWorkModel` (from the scraper) is trusted over loose keywords.
- **`assessEligibility(facts, ctx: UserEligibilityContext): EligibilityAssessment`** — Relative to `{ baseCountry, workAuthorizations }`, returns a verdict:
  - `worldwide` → `eligible`.
  - `region`/`country` — `eligible` if covered by `REGION_MEMBERS` (e.g. "emea" covers "nigeria"), else `eligible-with-sponsorship` if sponsorship offered, else `likely-ineligible`.
  - `onsite` — `eligible-with-sponsorship` if sponsorship offered; `likely-ineligible` if country-locked; otherwise `unclear`.

```ts
import { classifyEligibility, assessEligibility } from "@shared/eligibility";

const facts = classifyEligibility("Engineer", "Visa sponsorship available.", "Berlin, Germany", "onsite");
const verdict = assessEligibility(facts, { baseCountry: "nigeria", workAuthorizations: [] });
// verdict.verdict === "eligible-with-sponsorship"
```

#### `src/shared/filtering.ts` — Feed filtering & ranking

- **`applyFilter(items: JobWithMatch[], filter: JobFilter): JobWithMatch[]`** — AND-combines all active criteria:
  - `onlyEligible` keeps `eligible` + `eligible-with-sponsorship`; `onlySponsorship` keeps only `eligible-with-sponsorship`.
  - `text` uses `parseQueryTerms` (AND across terms; quoted phrases preserved; `c++`, `c#`, `.net`, `node.js` matched literally).
  - `location` substring; `workModels`/`providers` any-of; `minMatchPercent`; `postedWithinDays`.
  - `minAnnualUsd` hides jobs with **stated** pay below the floor, but **keeps** jobs with no stated pay.
- **`isEmptyFilter(filter): boolean`** — True when no criterion is set.
- **`parseQueryTerms(query): string[]`** — `"machine learning" python` → `["machine learning", "python"]`.
- **`sortByEligibilityThenMatch<T>(items: T[]): T[]`** — Orders `eligible` → `eligible-with-sponsorship` → `unclear` → `likely-ineligible`, then by match percent.

#### `src/shared/parsers.ts` — Posting fact extraction

Never guesses — facts are reported only when the text states them.

- **`parsePay(text, liveRates?): PayInfo`** — Parses symbol- or code-prefixed money amounts (with optional range), selects the best *salary* candidate (rejecting piecework like "$1k per task" and non-salary context like signing bonuses), annualizes to USD using live rates when provided (falling back to built-in approximations), and flags `fxApproximate` when a non-USD conversion happened.
- **`formatPay(pay): string | null`** — e.g. `"$120k–$150k/yr"` or `"₦400k/mo (≈ $3.1k/yr)"`.
- **`parseLevel(title, description?)`** — Title signals first, description fallback.
- **`parseYearsRequired(text): YearsRequired`** — "5+ years", "3-5 years", "minimum of 4 years", "5 years of experience".
- **`parseWorkModel(text): WorkModel`** — Hybrid beats stray "remote"; onsite only when explicit.
- **`parseWorkAuth(text): WorkAuthFacts`** — `clearanceRequired`, `usCitizenOnly`, `sponsorshipOffered` (true/false/null = unstated), plus `evidence[]`.
- **`parsePosting(title, description): ParsedPosting`** — Convenience wrapper returning all of the above.

```ts
import { parsePay, formatPay } from "@shared/parsers";

const pay = parsePay("Compensation: $120,000 - $150,000 per year");
formatPay(pay); // "$120k–$150k/yr"
```

#### `src/shared/truthGate.ts` — Anti-fabrication checker

The gate **inspects** drafts against the user's real source material; it never rewrites text. Callers decide whether to surface warnings or reject.

- **`checkTruth(draft: string, sources: TruthSources): TruthResult`** — Returns `{ ok, violations[] }`. Violation kinds: `number`, `percentage`, `year`, `skill`, `proper-noun`. Behaviors:
  - Numbers/percentages/years must appear in the source blob (resume + profile skills/industries/job function/years of experience).
  - `KNOWN_SKILLS` are checked **synonym-aware** — a draft claiming "Kubernetes" is not flagged if the user's sources say "k8s".
  - The job's own `jobTitle`/`jobCompany` are allowed even if not in the resume.
  - Guided gap-fill: user-supplied facts are appended to `resumeText` before checking, so legitimately-true statements clear.

```ts
import { checkTruth } from "@shared/truthGate";

const result = checkTruth("I improved performance by 40%.", sources);
// result.ok === false; result.violations = [{ kind: "percentage", value: "40%", reason: "..." }]
```

#### `src/shared/synonyms.ts` — Related-term dictionary

Curated, editable groups (skill families like `react ~ frontend`, role families like `cybersecurity → soc, ciso, pentester`). Transparent by design.

- **`relatedTerms(term): string[]`** — Unions every group a term belongs to (so `cloud security` pulls both cloud and security families).
- **`mentionsRelated(haystack, term): boolean`** — Synonym-aware containment.
- **`containsTerm(haystack, term): boolean`** — Word-boundary aware (`java` does not match `javascript`).
- **`roleSimilarity(jobFunction, title): number`** — 0..1 token-overlap with abbreviation resolution (`SWE → software engineer`).
- **`formatRoles(roles: string[]): string`** — Joins with commas, drops blanks.
- **`SUGGESTED_JOB_FUNCTIONS: string[]`** — Human-friendly labels for the profile picker.

#### `src/shared/crawlPolicy.ts` — Politeness & proof-of-coverage

- **`isNeverContactHost(urlOrHost): boolean`** — Hard block for LinkedIn, Indeed, Glassdoor, ZipRecruiter, Monster and subdomains.
- **`parseRobots(text): RobotsPolicy`** — RFC 9309 subset: `User-agent` groups, `Allow`/`Disallow` with longest-match-wins, `*` wildcard, `$` end-anchor, `Crawl-delay`. Matches `jobwell` UA first, else `*`.
- **`isPathAllowed(policy, path): boolean`** — Longest matching pattern wins; `Allow` breaks ties.
- **`decideClosures(storedJobIdsForBoard, outcome): CloseDecision`** — Proof-of-coverage job closing. A job is only closed if: the crawl completed without errors, saw ≥1 posting, and would close ≤50% of the board. Prevents partial crawls from wiping the feed.

#### `src/shared/customSource.ts` — User-configured RSS/JSON sources

- **`parseCustomSource(cfg, payload, sourceKey, now?): Job[]`** — Dispatches to `parseRssJobs` or `parseJsonJobs`.
- **`validateCustomConfig(cfg): string | null`** — Requires `https://`, a valid format, and (for JSON) a `title` mapping.
- **`parseRssJobs(xml, cfg, sourceKey, now)`** — Handles RSS `<item>` and Atom `<entry>`, CDATA, `<link href>`, and date parsing.
- **`parseJsonJobs(data, cfg, sourceKey, now)`** — Dot-path mapping (`data.results`, `org.name`, etc.). Empty `itemsPath` means the response is the array itself.

#### `src/shared/dedup.ts` — Cross-board de-duplication

- **`dedupeJobs(items: JobWithMatch[]): DedupedJob[]`** — Groups by normalized company + normalized title (drops seniority words and parentheticals). Keeps the most complete description as representative (tie-break: eligibility preference, then higher match), and attaches `sources[]` (distinct providers) and `duplicateCount`.

#### `src/shared/jobLink.ts` — Add-a-job-by-link (pure)

- **`matchKnownBoard(url): KnownBoardRef | null`** — Recognizes Greenhouse, Lever, Ashby, Workable, and Recruitee URLs to reuse their scrapers.
- **`isBlockedHost(url): boolean`** — Never-contact host check.
- **`extractJsonLdJob(html): ExtractedJob | null`** — Finds the first schema.org `JobPosting` in `<script type="application/ld+json">` (handles arrays and `@graph`).
- **`extractHeuristicJob(html): ExtractedJob`** — Fallback: `<h1>`/`<title>` and meta description.
- **`extractJobFromHtml(html, url): ExtractedJob`** — JSON-LD first, heuristic fallback; always returns something (possibly `via: "empty"`).
- **`manualJobId(url): string`** — Deterministic djb2-hashed id (`manual:link:<hex>`) so re-adding the same URL dedupes.
- **`toJob(e, inferWorkModel): Job`** — Builds a full `Job` with `provider: "manual"`, host as `board`.

#### `src/shared/contacts.ts` — LinkedIn connections

- **`parseCsvLine(line): string[]`** — RFC-4180-ish splitter: quoted fields, embedded commas, escaped quotes (`""`).
- **`parseLinkedInCsv(text): ContactImportResult`** — Tolerates the "Notes:" preamble; matches columns case-insensitively (`First Name`, `Company`, `Position`, `URL`, `Email Address`, `Connected On`); skips blank rows with notes; returns `{ contacts, notes }`.
- **`normalizeDate(raw): string`** — Formats to local `yyyy-mm-dd` (avoids timezone day-shift) or keeps raw text.
- **`displayName(c): string`** — Joins first/last with trimming.
- **`rankContacts(contacts, ctx: OutreachContext): RankedContact[]`** — Scores 0..100:
  - +55 company matches a target (substring either direction)
  - +25 recruiter/talent words in title
  - +15 leader words (`manager`, `head`, `vp`, `founder`, …)
  - +10 role overlap with target function
  - Drops zero-score contacts; ties break by most recently connected, then name.

#### `src/shared/linkedinProfile.ts` — LinkedIn data export

- **`parseCsv(text): Record<string, string>[]`** — Header + row objects.
- **`parseProfileCsv` / `parsePositionsCsv` / `parseEducationCsv` / `parseSkillsCsv`** — Each reads the respective CSV with tolerant column aliases.
- **`collateLinkedInExport(files): LinkedInProfileData`** — Takes any subset of `{ profile?, positions?, education?, skills? }` and returns `{ fullName, headline, summary, location, education[], workExperience[], skills[], notes[] }`.

#### `src/shared/analytics.ts` — Pipeline analytics

- **`computePipelineAnalytics(jobs: JobWithMatch[]): PipelineAnalytics`** — Considers only tracked jobs (with an `application`). Returns `statusCounts`, `funnel` (`Applied` → `Interviewing` → `Offer`, with `reached` and `conversionFromPrev`), headline `interviewRate`/`offerRate`/`rejectionRate`, and breakdowns by eligibility, work model, and source. Forward stage progression: a current `Offer` implies the app reached `Applied` and `Interviewing`; a `Rejected`/`Archived` app is only safely counted at `Applied`.
- **`computeStageTimeline(history, nowIso?): JobTimeline[]`** — Per-job spans with `days` and `current` flag (open spans measured to `nowIso`). Sorted most-recently-active first.
- **`computeStageDurations(history): StageDurationStat[]`** — Averages only **completed** spans (open stages don't skew the average).
- **`formatRate(rate): string`** — `0.6667 → "67%"`.
- **`formatDays(days): string`** — `<1 day`, `1 day`, `4 days`.

#### `src/shared/resume.ts` — Resume analysis & truthful tailoring

- **`readability(text): ReadabilityResult`** — Flesch–Kincaid grade, word/sentence counts, and a plain-language note.
- **`extractKeywords(text, limit?): string[]`** — Frequency-ranked tokens, stopword-filtered.
- **`keywordGap(resumeText, job): KeywordGap`** — `{ jobId, present[], missing[], coverage }` against a job's title + description.
- **`tailorTruthfully(resumeText, job): TailoringSuggestion`** — Returns **verbatim** resume lines ranked by overlap with job keywords, plus honest gaps to consider. Never rewords or fabricates.

#### `src/shared/interviewParse.ts` — Defensive AI JSON parsing

- **`parseInterviewJson(text): { questions, talkingPoints } | null`** — Extracts the first `{…}` block (tolerating prose/markdown), validates `kind` (defaults to `role-specific`), drops empty questions. Returns `null` if nothing usable.
- **`parseMockStep(text): ParsedMockStep | null`** — Parses `{ done, question }` or `{ done: true, summary: { strengths, improvements, talkingPoints } }`; a `done: true` with a missing summary yields empty arrays instead of crashing.

---

### Frontend bridge (renderer)

All bridge modules live under `src/renderer/bridge/` and use `@tauri-apps/api/core`'s `invoke()` plus Tauri plugins.

#### `src/renderer/bridge/tauriBridge.ts` — `window.jobwell` factory

- **`ping(): Promise<string>`** — Round-trip check (`"pong"`).
- **`createTauriBridge(): JobWellApi`** — Implements the full `JobWellApi`. Most methods delegate to `jobServiceWeb`; file-dialog methods delegate to `filesClient`. Inline logic:
  - `analyzeResume()` — Reads `combined_resume_text`, runs `readability` and `keywordGap` against the top 10 stored jobs.
  - `tailorForJob(jobId)` — Runs `tailorTruthfully` on the combined resume text.
  - `whoToMessage()` — Calls `rankContacts` with target companies derived from non-`Rejected`/non-`Archived` applications.
  - `validateCustomSource(cfg)` — Delegates to `validateCustomConfig`.

```ts
import { createTauriBridge } from "./bridge/tauriBridge";
window.jobwell = createTauriBridge();

// Later, in a component:
const { added, total } = await window.jobwell.refreshJobs();
```

#### `src/renderer/bridge/jobServiceWeb.ts` — The application core

`jobServiceWeb` is the object implementing the domain logic. Every method is typed against `@shared/*` and `JobWellApi`. Highlights:

| Method | Purpose |
| --- | --- |
| `getProfile` / `saveProfile` / `addSupplementaryFact` / `removeSupplementaryFact` | Profile CRUD; supplementary facts are deduped and trimmed. |
| `listJobs()` | Returns `JobWithMatch[]` — decorated with `match` (via `scoreJob`), `application`, `eligibility` (via `classifyEligibility`/`assessEligibility`), and `pay` (via `parsePay`/`formatPay`). |
| `refreshJobs()` | Fetches live FX (non-fatal), then all enabled sources (built-in boards + custom RSS/JSON), upserts, returns `{ added, total }`. |
| `resolveJobLink(url)` | Delegates to `resolveJobLinkWeb`. |
| `addManualJob(input)` | Builds a `Job` via `toJob`, upserts; returns `{ jobId, added }`. |
| `registerSiteAsSource(input)` | Adds the origin as a `custom` RSS source. |
| `setApplicationStatus` / `setReminder` / `untrack` | Tracker mutations; status changes append to `status_history`. |
| `listSavedSearches()` / `createSavedSearch` / `deleteSavedSearch` / `markSavedSearchSeen` | Saved searches with live `matchCount` and `newCount`. |
| `getResume` / `listResumes` / `deleteResume` | Resume library (multiple resumes, pooled). |
| `suggestProfileFromResumes()` | AI-assisted, opt-in suggestion of `fullName`, `location`, `skills`, `jobFunctions`, `education`, `workExperience` from the combined resume text. Returns suggestions only — never auto-applied. |
| `listContacts` / `deleteContact` / `clearContacts` / `importContactsFromText` | Contacts CRUD + CSV import (`replace` or `merge`). |
| `listJobSources` / `addJobSource` / `deleteJobSource` | Job sources CRUD. |
| `getAiConfig()` / `setAiConfig(config)` | `getAiConfig` merges `hasKey` (from `aiHasKey`) without revealing the key. `setAiConfig` stores the key via `aiStoreKey` or clears it via `aiClearKey`. |
| `generateCoverLetter(jobId, gapFacts?)` | Prompts the AI with system+user text and truth-gates the output via `checkTruth`. Returns `AiResult` with `truthViolations`. |
| `tailorResumeWithAi(jobId, gapFacts?)` | Same, with a resume-tailoring prompt. Refuses if no resume is imported. |
| `prepInterview(jobId)` | Generates 6–10 likely questions + 3–6 honest talking points; parses JSON via `parseInterviewJson`; truth-gates talking points. |
| `mockInterviewTurn(setup, transcript)` | Drives one turn of a mock interview. Tracks questions-asked vs total, gives brief feedback on the last answer, and returns a `summary` when done. Truth-gates either the next question or the summary. |
| `draftOutreach(contactId)` | Drafts a <90-word LinkedIn message grounded in the resume; truth-gated (the recipient's name/company are added to allowed sources). |
| `askAssistant(question)` | Answers strictly from the user's jobs and resume; truth-gated. |

**Truth-gate source assembly.** `truthSources(jobId?, extraFacts?)` builds a `TruthSources` from the **combined** text of all resumes, structured education/work history rendered via `renderStructuredProfile`, saved `supplementaryFacts`, plus any `gapFacts` the user typed. A fact present in *any* resume is accepted.

#### `src/renderer/bridge/aiClient.ts`

Thin wrappers over Rust AI commands:

- `aiHasKey(): Promise<boolean>`
- `aiStoreKey(key): Promise<void>`
- `aiClearKey(): Promise<void>`
- `chat({ provider, model, baseUrl, system, user }): Promise<AiResult>` — Invokes `ai_chat`; the key is attached inside Rust and never crosses into the webview.

#### `src/renderer/bridge/filesClient.ts`

File-dialog operations (Tauri dialog + fs plugins):

- **`importResume(): Promise<Resume | null>`** — Opens a picker (`.pdf`, `.docx`, `.txt`, `.md`), invokes `extract_resume_text`, saves via `storage.saveResume`.
- **`importLinkedInProfile()`** — Multi-select CSVs; routes by filename (`profile`, `position`, `education`, `skill`); returns `collateLinkedInExport(...)`.
- **`importContacts(mode)`** — Opens a CSV picker; delegates to `jobServiceWeb.importContactsFromText`.
- **`exportDocument(format, title, body, suggestedName)`** — Writes a `.txt` file. (Rich formats are a documented follow-up.)
- **`exportData(passphrase?)`** — Exports the `ExportBundle`; if a passphrase is supplied, invokes `backup_encrypt` and writes a `.jobwell` envelope; otherwise writes plain JSON.
- **`importData(mode, passphrase?)`** — Reads a backup file, auto-detects encryption via `backup_is_encrypted`; if encrypted and no passphrase, returns `{ needsPassphrase: true }`; otherwise decrypts via `backup_decrypt` and calls `storage.importAll`.
- **`deleteAllData(): Promise<void>`** — `storage.wipeAll()` + `ai_clear_key`.

#### `src/renderer/bridge/httpClient.ts`

- **`httpGet(url): Promise<FetchResult>`** — Routes through Rust `http_get` (no CORS wall). Returns `{ ok, status, text(), json() }`.
- **`mayFetch(origin, path): Promise<{ ok, reason? }>`** — Refuses never-contact hosts; loads and caches `robots.txt` per origin (per-refresh cache) and enforces `isPathAllowed`. 5xx responses fail closed (`Disallow: /`); network errors fail open (the actual fetch may still fail).
- **`clearRobotsCache(): void`** — Clears the robots cache.

#### `src/renderer/bridge/scrapersWeb.ts`

Provider scrapers. All map JSON→`Job` verbatim from the original Electron build; only transport changed (Rust `http_get`).

- **`fetchBoardsWeb(refs: BoardRef[]): Promise<Job[]>`** — For each ref: guards via `mayFetch`, dispatches to the provider fetcher, and sleeps **1 second between hosts** (polite). Individual provider failures are logged and skipped.
- **`fetchCustomWeb(cfg, sourceKey): Promise<Job[]>`** — Fetches a custom RSS/JSON source (guarded by `mayFetch`) and parses with `parseCustomSource`.
- **`fetchFxRatesWeb(): Promise<FxRates | null>`** — Live USD rates from `open.er-api.com`; returns `null` on any failure (pay conversion falls back gracefully).

Per-provider fetchers (`fetchGreenhouse`, `fetchLever`, `fetchAshby`, `fetchWorkable`, `fetchRecruitee`, `fetchRemoteOk`, `fetchRemotive`, `fetchHimalayas`, `fetchArbeitnow`, `fetchJobicy`, `fetchWeWorkRemotely`, `fetchWorkingNomads`, `fetchNoDesk`) produce consistent `Job` records with provider-prefixed ids and derived `workModel`.

#### `src/renderer/bridge/jobLinkWeb.ts`

- **`resolveJobLinkWeb(rawUrl): Promise<ResolveLinkResult>`** — Three-tier resolution:
  1. **Known board** — Uses `matchKnownBoard`; if found, fetches the board and picks the exact posting by `jobId` (or falls back to a draft).
  2. **Blocked host** — Returns manual-entry guidance.
  3. **Generic page** — `mayFetch` guard → `httpGet` → `extractJobFromHtml`. JSON-LD yields `ok: true` with a full `job`; heuristic yields `ok: true` with a `draft`; empty yields `ok: false` with manual-entry message. `recurringSuggestion` is populated for generic pages.

#### `src/renderer/bridge/storageClient.ts`

- **`class TauriStorage implements Storage`** — One `invoke(...)` call per `Storage` method. Notable:
  - `exportAll()` — Gathers every table into an `ExportBundle` with `EXPORT_SCHEMA_VERSION`, `app: "jobwell"`, `appVersion: "0.2.0"`. No secrets.
  - `importAll(bundle, mode)` — Validates `app === "jobwell"`, tolerates `schemaVersion > EXPORT_SCHEMA_VERSION` (adds a note), and (in `replace` mode) calls `wipeAll()` first. Replays profile, jobs, applications, saved searches, resume, AI config (no key), job sources, and contacts. Returns an `ImportSummary`.

#### `src/renderer/bridge/syncClient.ts`

Bring-your-own-cloud sync. The user picks a folder (Dropbox/Drive/iCloud); the app stores an encrypted backup there. The cloud only ever holds ciphertext; the passphrase stays in the OS vault.

- **`getSyncFolder()` / `chooseSyncFolder()` / `clearSyncFolder()`** — Manage the folder setting (`app_settings` key `syncFolder`).
- **`hasPassphrase()` / `setPassphrase(passphrase)`** — OS-vault passphrase helpers.
- **`getStatus(passphrase?)`** — `{ folder, hasPassphrase, remote: { exists, exportedAt }, newerAvailable }`. `newerAvailable` is true when the remote `exportedAt` is newer than the last pulled timestamp.
- **`push(passphrase?)`** — Exports locally, encrypts via `backup_encrypt`, writes via `sync_write`, and records the written `exportedAt` as last-pulled (so our own push isn't flagged as a remote update).
- **`pull(passphrase?)`** — Reads, decrypts, and imports with `mode: "replace"` (last-write-wins; the caller is expected to confirm first).

#### `src/renderer/bridge/openExternal.ts`

- **`openExternal(url): Promise<void>`** — Opens a URL in the system browser via `@tauri-apps/plugin-opener`. In a Tauri webview, `<a target="_blank">` does nothing; all job/contact links must go through this helper.

---

### Rust backend (Tauri)

All commands are registered in `src-tauri/src/lib.rs` and implemented in `src-tauri/src/commands.rs`. Storage lives in `src-tauri/src/storage.rs`; the SQLite schema in `src-tauri/src/db.rs`.

#### `src-tauri/src/lib.rs` — App entry

- **`pub fn run()`** — Builds the Tauri app, registers the `dialog`, `fs`, and `opener` plugins, opens the SQLite DB at `<app_data_dir>/jobwell.db` (creating the directory if needed), stores the connection in `AppState { db: Mutex<rusqlite::Connection> }`, and registers all command handlers.
- **`pub struct AppState`** — `{ db: Mutex<rusqlite::Connection> }`. All storage commands lock this mutex before running.

`src-tauri/src/main.rs` is a two-line shim that calls `jobwell_lib::run()` and sets `windows_subsystem = "windows"` in release builds.

#### `src-tauri/src/commands.rs` — Command surface

Every command takes `State<AppState>` where applicable and returns `Result<T, String>` (or a serializable struct). Grouped by area:

| Group | Commands |
| --- | --- |
| **Misc** | `ping`, `http_get(url)` (async, blocking thread) |
| **Profile** | `get_profile`, `save_profile` |
| **Jobs** | `list_jobs`, `upsert_jobs`, `delete_jobs` |
| **Applications** | `list_applications`, `set_application_status(job_id, status, notes?)`, `set_reminder(job_id, reminder_at?)`, `delete_application`, `list_status_history` |
| **Saved searches** | `list_saved_searches`, `create_saved_search(name, filter, alert)`, `delete_saved_search(id)`, `update_saved_search_seen(id, job_ids)` |
| **Resumes** | `get_resume`, `list_resumes`, `save_resume(file_name, text)`, `delete_resume(id)`, `combined_resume_text` |
| **AI config** | `get_ai_config`, `save_ai_config(provider, model?, base_url?)` |
| **Job sources** | `list_job_sources`, `add_job_source(source)`, `delete_job_source(id)` |
| **FX** | `get_fx_rates`, `save_fx_rates(fx)` |
| **Contacts** | `list_contacts`, `add_contacts`, `replace_contacts`, `delete_contact(id)`, `clear_contacts` |
| **Wipe** | `wipe_all` |
| **AI** | `ai_has_key`, `ai_store_key(key)`, `ai_clear_key`, `ai_chat(provider, model?, base_url?, system, user)` (async, blocking thread) |
| **Backup crypto** | `backup_encrypt(data, passphrase)`, `backup_decrypt(envelope, passphrase)`, `backup_is_encrypted(value)` |
| **Settings** | `get_setting(key)`, `set_setting(key, value)` |
| **Cloud sync** | `sync_write(folder, contents)`, `sync_read(folder)`, `sync_info(folder)`, `sync_has_passphrase`, `sync_store_passphrase`, `sync_get_passphrase`, `sync_clear_passphrase` |
| **Resume extraction** | `extract_resume_text(path)` (async, blocking thread) |

`http_get` and `ai_chat` and `extract_resume_text` use `tauri::async_runtime::spawn_blocking` so heavy work doesn't stall the UI thread.

#### `src-tauri/src/ai.rs` — AI providers + secret store

- **Secret helpers** (OS vault via `keyring`, service `com.jobwell.app`): `secret_exists(account)`, `secret_store(account, value)`, `secret_get(account)`, `secret_delete(account)`.
- **AI key helpers**: `has_api_key()`, `store_api_key(key)`, `clear_api_key()`. Empty string deletes the credential.
- **`pub fn chat(provider, model?, base_url?, system, user) -> AiResult`** — Dispatches:
  - `"none"` → error `AiResult`.
  - `"ollama"` → POST `{base}/api/chat`, default base `http://127.0.0.1:11434`, default model `llama3`.
  - `"lmstudio"` / `"openai"` / `"deepseek"` → OpenAI-compatible `{base}/v1/chat/completions`; defaults: `http://127.0.0.1:1234` / `local-model` (lmstudio, no key), `https://api.openai.com` / `gpt-4o-mini` (openai, key required), `https://api.deepseek.com` / `deepseek-chat` (deepseek, key required).
  - `"anthropic"` → POST `{base}/v1/messages`, default base `https://api.anthropic.com`, model `claude-3-5-haiku-latest`, `max_tokens: 1024`, `anthropic-version: 2023-06-01`.
  - HTTP client: 120s timeout, `User-Agent: jobwell/0.2.0`.
  - Errors are wrapped into an `AiResult { ok: false, text, used_provider }`.

#### `src-tauri/src/http.rs` — Guarded HTTP GET

- **`pub fn get(url: &str) -> HttpResponse`** — Returns `{ ok, status, body, error }`.
  - Rejects non-`http(s)` schemes.
  - Hard-refuses the never-contact host list (mirror of TS `NEVER_CONTACT`) — defense in depth.
  - 20s timeout, `User-Agent: jobwell/0.2.0`.
  - Any HTTP status is returned with its body; only network failures and policy refusals set `error` with `status: 0`.

#### `src-tauri/src/crypto_backup.rs` — Encrypted backup (`.jobwell`)

Byte-compatible with the previous Electron format: **scrypt** (N=2^15, r=8, p=1) → 32-byte key; **AES-256-GCM**; base64 fields in a self-describing JSON envelope.

- **`EncryptedEnvelope`** — `{ magic: "jobwell-encrypted-backup", version: 1, kdf: "scrypt", cipher: "aes-256-gcm", salt, iv, authTag, ciphertext }`.
- **`encrypt(data, passphrase): Result<EncryptedEnvelope, String>`** — Rejects passphrases shorter than 6 characters. Random 16-byte salt, 12-byte IV. Splits the GCM tag from the ciphertext to mirror the JS envelope.
- **`decrypt(env, passphrase): Result<String, String>`** — Validates `magic`/`cipher`, reattaches the tag, and decrypts. Returns a friendly error on wrong passphrase or tampered file.
- **`is_encrypted_envelope(v: &Value): bool`** — Checks `magic` + `cipher`.

> **Note on NFKC:** `unicode_nfkc` is currently identity (no extra dependency). ASCII passphrases round-trip; cross-app compatibility with the Electron build on non-ASCII passphrases is tracked as a follow-up.

#### `src-tauri/src/db.rs` — SQLite schema + migrations

- **`open(db_path) -> rusqlite::Result<Connection>`** — Creates the parent directory, enables WAL and foreign keys, runs `migrate`.
- **`migrate(conn)`** — Creates tables: `profile`, `jobs`, `applications`, `saved_searches`, `resumes`, `resume` (legacy), `ai_config`, `job_sources`, `fx_rates`, `status_history`, `contacts` (with `dedupeKey` UNIQUE), `app_settings`.
  - One-time migration folds a legacy single `resume` row into `resumes` and clears the old row.
  - Additive columns for the structured profile (`fullName`, `linkedinUrl`, `education`, `workExperience`) are added via `add_column_if_missing` (SQLite lacks `ADD COLUMN IF NOT EXISTS`).
- **`open_in_memory()`** (test-only) — Same migration against an in-memory DB.

#### `src-tauri/src/resume.rs` — Resume text extraction

- **`extract_text(path): Result<String, String>`** — Dispatches on extension:
  - `.txt` / `.md` — `std::fs::read_to_string`, trimmed.
  - `.pdf` — `pdf_extract::extract_text`; returns an explicit error when the PDF has no text layer (scans).
  - `.docx` — Opens the zip, reads `word/document.xml`, extracts `<w:t>` runs, breaks on `</w:p>`, handles `<w:tab>` and `<w:br>`, and unescapes XML entities.
  - Anything else — returns `Err("Unsupported resume format: .<ext>")`.
- **`docx_xml_to_text(xml)`** — Streaming scanner over the XML body (no full DOM parse).
- **`normalize_ws(s)`** — Collapses whitespace per line and drops blank lines.

#### `src-tauri/src/storage.rs` — SQLite operations

Returns and accepts `serde_json::Value` shaped exactly like the TS domain types. Highlights:

- **Profile** — `get_profile`, `save_profile` (upsert on `id=1`). Legacy single-string `jobFunction` migrates to a one-element array via `parse_job_function`.
- **Jobs** — `list_jobs` (ordered by `fetchedAt DESC`), `upsert_jobs` (returns count newly added; `ON CONFLICT(id) DO NOTHING`), `delete_jobs`.
- **Applications** — `set_application_status` logs a `status_history` row only when the status actually changes (editing notes doesn't log). `delete_application` also clears that job's history.
- **Saved searches** — `list_saved_searches`, `create_saved_search`, `delete_saved_search`, `update_saved_search_seen`.
- **Resumes** — `list_resumes`, `get_resume` (returns the most recently imported — back-compat for the old single-row API), `add_resume`, `delete_resume`, `combined_resume_text` (all resume texts joined with blank lines).
- **AI config** — `get_ai_config`, `save_ai_config`.
- **Job sources** — `list_job_sources`, `add_job_source` (upsert on `(provider, board)`), `delete_job_source`.
- **FX** — `get_fx_rates`, `save_fx_rates`.
- **Contacts** — `list_contacts`, `add_contacts` (dedupes by `dedupeKey` — profile URL if present, else normalized name+company), `replace_contacts` (delete all + add), `delete_contact`, `clear_contacts`.
- **Wipe** — `wipe_all` clears every user table.
- **Settings** — `get_setting(key)` / `set_setting(key, value)` on `app_settings`.

#### `src-tauri/src/sync.rs` — Sync file I/O

- **`write(folder, contents)`** — Writes `<folder>/jobwell-sync.jobwell`; rejects empty or non-existent folders.
- **`read(folder)`** — Returns `Ok(None)` if the file doesn't exist, else `Ok(Some(contents))`.
- **`info(folder) -> SyncFileInfo`** — `{ exists, modified_ms }`.

---

## Contributing

1. **Fork and branch.** Create a feature branch off `main`.
2. **Keep business logic in `src/shared/`.** It must remain pure (no network, no file I/O, no Node-only APIs) so it stays portable and testable. I/O belongs in `src/renderer/bridge/` or `src-tauri/src/`.
3. **Add tests for pure logic.** Vitest tests live alongside their module (`*.test.ts`). Rust unit tests live under `#[cfg(test)]` in the relevant file. Run both before opening a PR:
   ```bash
   npm test
   cd src-tauri && cargo test
   ```
4. **Preserve honesty guarantees.**
   - Never invent facts in parsers — report only what the text states.
   - Any new AI-generated text path must run through `checkTruth` and surface `truthViolations`.
   - New sources must respect `crawlPolicy` (never-contact + robots.txt) and the polite 1s inter-host delay.
   - New storage backends must implement the full `Storage` interface (`src/shared/storage.ts`).
5. **Backwards compatibility.** `EXPORT_SCHEMA_VERSION` bumps must tolerate older files (see how v1 bundles without `contacts` are handled). DB migrations must be additive.
6. **Conventional commits and clear PR descriptions.** Mention which pillar (Discovery / Eligibility / Tracking / AI) the change affects and any user-visible behavior changes.
7. **Security.** Never log, print, or return API keys or sync passphrases. Secrets go through `keyring` (Rust) — never into the SQLite DB, never across `invoke()`.

---

## License

**Not specified.** No license file or header was detected in the provided source. If you intend to reuse this code, please contact the author (**Munachi Uk**) to confirm licensing terms.

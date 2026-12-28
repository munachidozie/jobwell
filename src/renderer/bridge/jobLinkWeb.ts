// Add-a-job-by-link resolver for the Tauri frontend. Reuses the tested pure
// logic in shared/jobLink (known-board matching, JSON-LD / heuristic HTML
// extraction, blocked-host detection, Job assembly) and fetches through Rust.
import type { Job, ResolveLinkResult, WorkModel } from "@shared/types";
import {
  extractJobFromHtml,
  isBlockedHost,
  matchKnownBoard,
  toJob,
} from "@shared/jobLink";
import { parseWorkModel } from "@shared/parsers";
import { httpGet, mayFetch } from "./httpClient";
import { fetchBoardsWeb } from "./scrapersWeb";

function inferWorkModel(text: string): WorkModel {
  const parsed = parseWorkModel(text);
  if (parsed !== "unknown") return parsed;
  return text.trim().length > 0 ? "onsite" : "unknown";
}

const empty = { title: "", company: "", location: "", description: "", url: "", via: "empty" as const };

export async function resolveJobLinkWeb(rawUrl: string): Promise<ResolveLinkResult> {
  const url = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, job: null, draft: null, message: "That doesn't look like a valid URL.", recurringSuggestion: null };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, job: null, draft: null, message: "Only http(s) links are supported.", recurringSuggestion: null };
  }
  const host = parsed.hostname.replace(/^www\./, "");

  // 1) Known board → reuse the scraper for a full, clean result.
  const known = matchKnownBoard(url);
  if (known) {
    try {
      const jobs = await fetchBoardsWeb([{ provider: known.provider, board: known.board }]);
      let picked: Job | undefined;
      if (known.jobId) {
        picked = jobs.find((j) => j.id.endsWith(`:${known.jobId}`) || j.url.includes(known.jobId!));
      }
      if (picked) {
        return { ok: true, job: picked, draft: null, message: `Read from ${known.provider} (${known.board}).`, recurringSuggestion: null };
      }
      return {
        ok: true,
        job: null,
        draft: jobs[0]
          ? { title: jobs[0].title, company: jobs[0].company, location: jobs[0].location, description: jobs[0].description, url, via: "json-ld" }
          : { ...empty, url },
        message: `Recognized a ${known.provider} board (${known.board}) but couldn't pinpoint this exact posting. Confirm the details below.`,
        recurringSuggestion: null,
      };
    } catch (err) {
      return { ok: false, job: null, draft: { ...empty, url }, message: `Couldn't reach the ${known.provider} board: ${String(err)}. Enter the details manually.`, recurringSuggestion: null };
    }
  }

  // 2) Blocked host → manual entry.
  if (isBlockedHost(url)) {
    return { ok: false, job: null, draft: { ...empty, url }, message: `${host} blocks automated reading, so JobWell can't fetch it. Paste the job's details below to add it manually.`, recurringSuggestion: null };
  }

  // 3) Generic page → robots-guarded fetch + extract.
  const origin = `${parsed.protocol}//${parsed.host}`;
  const guard = await mayFetch(origin, parsed.pathname || "/");
  if (!guard.ok) {
    return { ok: false, job: null, draft: { ...empty, url }, message: `Can't fetch this page (${guard.reason}). Enter the details manually below.`, recurringSuggestion: null };
  }

  let html: string;
  try {
    const res = await httpGet(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    html = res.text();
  } catch (err) {
    return { ok: false, job: null, draft: { ...empty, url }, message: `Couldn't read that page (${String(err)}). Enter the details manually below.`, recurringSuggestion: null };
  }

  const extracted = extractJobFromHtml(html, url);
  const recurring = { host, url: origin };

  if (extracted.via === "json-ld" && extracted.title) {
    return { ok: true, job: toJob(extracted, inferWorkModel), draft: extracted, message: `Read structured job data from ${host}. Confirm or edit below.`, recurringSuggestion: recurring };
  }
  if (extracted.via === "heuristic" && (extracted.title || extracted.description)) {
    return { ok: true, job: null, draft: extracted, message: `Couldn't find structured job data on ${host}; pulled a rough draft. Please check and complete the details below.`, recurringSuggestion: recurring };
  }
  return { ok: false, job: null, draft: { ...extracted, url }, message: `Couldn't extract job details from ${host}. Enter them manually below.`, recurringSuggestion: recurring };
}

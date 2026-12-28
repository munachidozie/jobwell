// Job-board scrapers, running in the frontend but fetching through Rust
// (httpClient). The JSON→Job mapping is ported verbatim from the Electron
// scrapers so output is identical; only the transport changed (Rust http_get
// instead of Node fetch). Politeness (never-contact + robots.txt) is enforced
// by mayFetch before each provider is contacted.
import type { BoardRef, Job, WorkModel } from "@shared/types";
import type { CustomSourceConfig } from "@shared/storage";
import { parseWorkModel } from "@shared/parsers";
import { parseCustomSource } from "@shared/customSource";
import { httpGet, mayFetch } from "./httpClient";

function inferWorkModel(text: string): WorkModel {
  const parsed = parseWorkModel(text);
  if (parsed !== "unknown") return parsed;
  return text.trim().length > 0 ? "onsite" : "unknown";
}

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&#?\w+;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const PROVIDER_HOST: Record<string, string> = {
  greenhouse: "https://boards-api.greenhouse.io",
  lever: "https://api.lever.co",
  ashby: "https://api.ashbyhq.com",
  workable: "https://apply.workable.com",
  recruitee: "https://recruitee.com",
  remoteok: "https://remoteok.com",
  remotive: "https://remotive.com",
};

const now = () => new Date().toISOString();

// ---- Individual providers (mapping ported from the TS scrapers) ----------

async function fetchGreenhouse(board: string): Promise<Job[]> {
  const res = await httpGet(
    `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board)}/jobs?content=true`,
  );
  if (!res.ok) throw new Error(`Greenhouse ${board}: HTTP ${res.status}`);
  const data = res.json() as { jobs?: any[] };
  const t = now();
  return (data.jobs ?? []).map((j) => {
    const location = j.location?.name ?? "";
    return {
      id: `greenhouse:${board}:${j.id}`,
      provider: "greenhouse",
      board,
      company: j.company_name ?? board,
      title: j.title,
      location,
      workModel: inferWorkModel(location),
      url: j.absolute_url,
      postedAt: j.updated_at ?? null,
      description: j.content ? stripHtml(j.content) : "",
      fetchedAt: t,
    } as Job;
  });
}

async function fetchLever(board: string): Promise<Job[]> {
  const res = await httpGet(
    `https://api.lever.co/v0/postings/${encodeURIComponent(board)}?mode=json`,
  );
  if (!res.ok) throw new Error(`Lever ${board}: HTTP ${res.status}`);
  const data = res.json() as any[];
  const t = now();
  return (data ?? []).map((p) => {
    const location = p.categories?.location ?? "";
    return {
      id: `lever:${board}:${p.id}`,
      provider: "lever",
      board,
      company: board,
      title: p.text,
      location,
      workModel: inferWorkModel(location),
      url: p.hostedUrl,
      postedAt: p.createdAt ? new Date(p.createdAt).toISOString() : null,
      description: p.descriptionPlain ?? "",
      fetchedAt: t,
    } as Job;
  });
}

async function fetchAshby(board: string): Promise<Job[]> {
  const res = await httpGet(
    `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(board)}?includeCompensation=true`,
  );
  if (!res.ok) throw new Error(`Ashby ${board}: HTTP ${res.status}`);
  const data = res.json() as { jobs?: any[] };
  const t = now();
  return (data.jobs ?? []).map((j) => {
    const location = j.isRemote ? `Remote ${j.location ?? ""}`.trim() : j.location ?? "";
    const description = j.descriptionPlain ?? (j.descriptionHtml ? stripHtml(j.descriptionHtml) : "");
    return {
      id: `ashby:${board}:${j.id}`,
      provider: "ashby",
      board,
      company: board,
      title: j.title,
      location,
      workModel: inferWorkModel(location),
      url: j.jobUrl ?? `https://jobs.ashbyhq.com/${board}/${j.id}`,
      postedAt: j.publishedDate ?? null,
      description,
      fetchedAt: t,
    } as Job;
  });
}

async function fetchWorkable(board: string): Promise<Job[]> {
  const res = await httpGet(
    `https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(board)}?details=true`,
  );
  if (!res.ok) throw new Error(`Workable ${board}: HTTP ${res.status}`);
  const data = res.json() as { jobs?: any[]; name?: string };
  const company = data.name ?? board;
  const t = now();
  return (data.jobs ?? []).map((j) => {
    const place = [j.city, j.state, j.country].filter(Boolean).join(", ");
    const location = j.remote ? `Remote ${place}`.trim() : place;
    return {
      id: `workable:${board}:${j.shortcode}`,
      provider: "workable",
      board,
      company,
      title: j.title,
      location,
      workModel: inferWorkModel(location),
      url: j.url ?? j.application_url ?? `https://apply.workable.com/${board}/j/${j.shortcode}`,
      postedAt: j.published_on ?? null,
      description: j.description ? stripHtml(j.description) : "",
      fetchedAt: t,
    } as Job;
  });
}

async function fetchRecruitee(board: string): Promise<Job[]> {
  const res = await httpGet(`https://${encodeURIComponent(board)}.recruitee.com/api/offers/`);
  if (!res.ok) throw new Error(`Recruitee ${board}: HTTP ${res.status}`);
  const data = res.json() as { offers?: any[] };
  const t = now();
  return (data.offers ?? []).map((o) => {
    const place = o.location ?? [o.city, o.country].filter(Boolean).join(", ");
    const location = o.remote ? `Remote ${place}`.trim() : place;
    return {
      id: `recruitee:${board}:${o.id}`,
      provider: "recruitee",
      board,
      company: o.company_name ?? board,
      title: o.title,
      location,
      workModel: inferWorkModel(location),
      url: o.careers_url ?? o.careers_apply_url ?? `https://${board}.recruitee.com/o/${o.id}`,
      postedAt: o.published_at ?? null,
      description: o.description ? stripHtml(o.description) : "",
      fetchedAt: t,
    } as Job;
  });
}

function remoteLocation(raw?: string): string {
  const loc = (raw ?? "").trim();
  if (!loc || /^(anywhere|worldwide|🌏|🌍|🌎)$/i.test(loc)) return "Remote - Worldwide";
  return `Remote - ${loc}`;
}

async function fetchRemoteOk(): Promise<Job[]> {
  const res = await httpGet("https://remoteok.com/api");
  if (!res.ok) throw new Error(`RemoteOK: HTTP ${res.status}`);
  const data = res.json() as any[];
  const t = now();
  return (data ?? [])
    .filter((p) => !p.legal && p.position)
    .map((p) => {
      const location = remoteLocation(p.location);
      const tags = (p.tags ?? []).join(", ");
      return {
        id: `remoteok:feed:${p.id ?? p.slug}`,
        provider: "remoteok",
        board: "feed",
        company: p.company ?? "Unknown",
        title: p.position,
        location,
        workModel: "remote",
        url: p.url ?? `https://remoteok.com/remote-jobs/${p.slug ?? p.id}`,
        postedAt: p.date ?? null,
        description: `${tags ? tags + ". " : ""}${p.description ? stripHtml(p.description) : ""}`.trim(),
        fetchedAt: t,
      } as Job;
    });
}

async function fetchRemotive(): Promise<Job[]> {
  const res = await httpGet("https://remotive.com/api/remote-jobs");
  if (!res.ok) throw new Error(`Remotive: HTTP ${res.status}`);
  const data = res.json() as { jobs?: any[] };
  const t = now();
  return (data.jobs ?? []).map((j) => {
    const location = remoteLocation(j.candidate_required_location);
    return {
      id: `remotive:feed:${j.id}`,
      provider: "remotive",
      board: "feed",
      company: j.company_name,
      title: j.title,
      location,
      workModel: "remote",
      url: j.url,
      postedAt: j.publication_date ?? null,
      description: `${j.category ? j.category + ". " : ""}${j.description ? stripHtml(j.description) : ""}`.trim(),
      fetchedAt: t,
    } as Job;
  });
}

async function fetchBoard(ref: BoardRef): Promise<Job[]> {
  const origin = PROVIDER_HOST[ref.provider];
  if (origin) {
    const guard = await mayFetch(origin, "/");
    if (!guard.ok) {
      console.warn(`Skipping ${ref.provider}:${ref.board} — ${guard.reason}`);
      return [];
    }
  }
  switch (ref.provider) {
    case "greenhouse": return fetchGreenhouse(ref.board);
    case "lever": return fetchLever(ref.board);
    case "ashby": return fetchAshby(ref.board);
    case "workable": return fetchWorkable(ref.board);
    case "recruitee": return fetchRecruitee(ref.board);
    case "remoteok": return fetchRemoteOk();
    case "remotive": return fetchRemotive();
    default: return [];
  }
}

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function fetchBoardsWeb(refs: BoardRef[]): Promise<Job[]> {
  const all: Job[] = [];
  for (let i = 0; i < refs.length; i++) {
    try {
      all.push(...(await fetchBoard(refs[i])));
    } catch (err) {
      console.error(`Board fetch failed for ${refs[i].provider}:${refs[i].board}`, err);
    }
    if (i < refs.length - 1) await delay(1000); // polite 1/sec between hosts
  }
  return all;
}

// Custom RSS/JSON source, fetched through Rust and parsed by the shared parser.
export async function fetchCustomWeb(
  cfg: CustomSourceConfig,
  sourceKey: string,
): Promise<Job[]> {
  let origin: string;
  let path: string;
  try {
    const u = new URL(cfg.url);
    origin = `${u.protocol}//${u.host}`;
    path = u.pathname || "/";
  } catch {
    console.warn(`Custom source ${sourceKey}: invalid URL ${cfg.url}`);
    return [];
  }
  const guard = await mayFetch(origin, path);
  if (!guard.ok) {
    console.warn(`Custom source ${sourceKey} skipped — ${guard.reason}`);
    return [];
  }
  const res = await httpGet(cfg.url);
  if (!res.ok) throw new Error(`Custom ${sourceKey}: HTTP ${res.status}`);
  if (cfg.format === "json") {
    return parseCustomSource(cfg, { json: res.json() }, sourceKey);
  }
  return parseCustomSource(cfg, { text: res.text() }, sourceKey);
}

// Live FX rates (base USD) from open.er-api.com, fetched through Rust.
export async function fetchFxRatesWeb(): Promise<import("@shared/storage").FxRates | null> {
  try {
    const res = await httpGet("https://open.er-api.com/v6/latest/USD");
    if (!res.ok) return null;
    const data = res.json() as {
      result?: string;
      rates?: Record<string, number>;
      time_last_update_utc?: string;
    };
    if (data.result !== "success" || !data.rates || !data.rates.USD) return null;
    if (typeof data.rates.NGN !== "number") return null;
    return {
      base: "USD",
      rates: data.rates,
      fetchedAt: new Date().toISOString(),
      date: data.time_last_update_utc ?? null,
    };
  } catch {
    return null;
  }
}

// Frontend HTTP helper: routes all network through the Rust `http_get` command
// (no browser CORS wall), and applies the tested crawl-safety policy
// (never-contact + robots.txt) in TS before fetching — same guarantees as the
// old Electron scrapers.
import { invoke } from "@tauri-apps/api/core";
import {
  isNeverContactHost,
  isPathAllowed,
  parseRobots,
  type RobotsPolicy,
} from "@shared/crawlPolicy";

interface RustHttpResponse {
  ok: boolean;
  status: number;
  body: string;
  error: string | null;
}

async function rustGet(url: string): Promise<RustHttpResponse> {
  return invoke<RustHttpResponse>("http_get", { url });
}

// A fetch-like result the ported scrapers consume.
export interface FetchResult {
  ok: boolean;
  status: number;
  text(): string;
  json(): unknown;
}

export async function httpGet(url: string): Promise<FetchResult> {
  const r = await rustGet(url);
  if (r.error) throw new Error(r.error);
  return {
    ok: r.ok,
    status: r.status,
    text: () => r.body,
    json: () => JSON.parse(r.body),
  };
}

// Per-refresh robots.txt cache (origin -> policy), mirroring the old behavior.
const robotsCache = new Map<string, RobotsPolicy>();

async function loadRobots(origin: string): Promise<RobotsPolicy> {
  try {
    const res = await rustGet(`${origin}/robots.txt`);
    if (res.error) return parseRobots(""); // network error: allow (fetch may still fail)
    if (!res.ok) {
      return res.status >= 500
        ? parseRobots("User-agent: *\nDisallow: /")
        : parseRobots("");
    }
    return parseRobots(res.body);
  } catch {
    return parseRobots("");
  }
}

// Guard a fetch: refuse never-contact hosts, honor robots.txt for the path.
export async function mayFetch(
  origin: string,
  path: string,
): Promise<{ ok: boolean; reason?: string }> {
  if (isNeverContactHost(origin)) {
    return { ok: false, reason: `${origin} is on the never-contact list.` };
  }
  let policy = robotsCache.get(origin);
  if (!policy) {
    policy = await loadRobots(origin);
    robotsCache.set(origin, policy);
  }
  if (!isPathAllowed(policy, path)) {
    return { ok: false, reason: `robots.txt disallows ${path} on ${origin}.` };
  }
  return { ok: true };
}

export function clearRobotsCache(): void {
  robotsCache.clear();
}

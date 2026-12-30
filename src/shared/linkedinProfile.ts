// Parse a LinkedIn data export (the CSVs you download from
// Settings → Data Privacy → Get a copy of your data) into structured profile
// fields. Pure and testable; the file picking/reading lives in the frontend.
//
// LinkedIn provides several CSVs. We read the ones relevant to a profile:
//   Profile.csv    — First/Last Name, Headline, Summary, Geo/Industry
//   Positions.csv  — Company Name, Title, Started/Finished On, Description
//   Education.csv  — School Name, Degree Name, Start/End Date
//   Skills.csv     — Name
// Any subset may be present; we parse whatever we're given.
import { parseCsvLine } from "./contacts";
import type { EducationEntry, WorkEntry } from "./types";

// Split CSV text into rows, respecting quoted fields that span newlines.
function splitRows(text: string): string[] {
  const rows: string[] = [];
  let row = "";
  let inQuotes = false;
  const s = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '"') {
      if (inQuotes && s[i + 1] === '"') {
        row += '""';
        i++;
        continue;
      }
      inQuotes = !inQuotes;
      row += ch;
    } else if (ch === "\n" && !inQuotes) {
      rows.push(row);
      row = "";
    } else {
      row += ch;
    }
  }
  if (row.length > 0) rows.push(row);
  return rows.filter((r) => r.trim().length > 0);
}

// Parse a CSV into an array of row objects keyed by normalized header names.
export function parseCsv(text: string): Record<string, string>[] {
  const rows = splitRows(text);
  if (rows.length < 2) return [];
  const headers = parseCsvLine(rows[0]).map((h) => h.trim().toLowerCase());
  const out: Record<string, string>[] = [];
  for (let i = 1; i < rows.length; i++) {
    const cells = parseCsvLine(rows[i]);
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      obj[h] = (cells[idx] ?? "").trim();
    });
    out.push(obj);
  }
  return out;
}

// Pull the first present value among candidate header names.
function pick(row: Record<string, string>, ...keys: string[]): string {
  for (const k of keys) {
    const v = row[k.toLowerCase()];
    if (v) return v;
  }
  return "";
}

export interface LinkedInProfileData {
  fullName: string;
  headline: string;
  summary: string;
  location: string;
  education: EducationEntry[];
  workExperience: WorkEntry[];
  skills: string[];
  notes: string[];
}

// The export's dates look like "Jan 2020" or "2020". Keep as-is (free text);
// the structured fields accept free-text dates.
function normalizeDate(raw: string): string {
  const s = raw.trim();
  return /present|current/i.test(s) ? "" : s;
}

export function parseProfileCsv(text: string): Partial<LinkedInProfileData> {
  const rows = parseCsv(text);
  if (rows.length === 0) return {};
  const r = rows[0]; // Profile.csv has a single data row
  const first = pick(r, "first name");
  const last = pick(r, "last name");
  return {
    fullName: [first, last].filter(Boolean).join(" ").trim(),
    headline: pick(r, "headline"),
    summary: pick(r, "summary"),
    location: pick(r, "geo location", "location"),
  };
}

export function parsePositionsCsv(text: string): WorkEntry[] {
  return parseCsv(text)
    .map((r) => ({
      company: pick(r, "company name", "company"),
      title: pick(r, "title"),
      startDate: normalizeDate(pick(r, "started on", "start date")),
      endDate: normalizeDate(pick(r, "finished on", "end date")),
      description: pick(r, "description"),
    }))
    .filter((w) => w.company || w.title);
}

export function parseEducationCsv(text: string): EducationEntry[] {
  return parseCsv(text)
    .map((r) => ({
      school: pick(r, "school name", "school"),
      degree: [pick(r, "degree name", "degree"), pick(r, "field of study")]
        .filter(Boolean)
        .join(", "),
      startDate: normalizeDate(pick(r, "start date", "started on")),
      endDate: normalizeDate(pick(r, "end date", "finished on")),
    }))
    .filter((e) => e.school);
}

export function parseSkillsCsv(text: string): string[] {
  return parseCsv(text)
    .map((r) => pick(r, "name", "skill"))
    .filter(Boolean);
}

// Given the contents of whichever LinkedIn CSVs the user provided (keyed by a
// lowercased filename hint), collate into one structured result. Each file is
// optional. `notes` explains what was found/skipped.
export function collateLinkedInExport(files: {
  profile?: string;
  positions?: string;
  education?: string;
  skills?: string;
}): LinkedInProfileData {
  const notes: string[] = [];
  const result: LinkedInProfileData = {
    fullName: "",
    headline: "",
    summary: "",
    location: "",
    education: [],
    workExperience: [],
    skills: [],
    notes,
  };

  if (files.profile) {
    const p = parseProfileCsv(files.profile);
    Object.assign(result, {
      fullName: p.fullName ?? "",
      headline: p.headline ?? "",
      summary: p.summary ?? "",
      location: p.location ?? "",
    });
    notes.push("Read Profile.csv.");
  }
  if (files.positions) {
    result.workExperience = parsePositionsCsv(files.positions);
    notes.push(`Read ${result.workExperience.length} position(s).`);
  }
  if (files.education) {
    result.education = parseEducationCsv(files.education);
    notes.push(`Read ${result.education.length} education entr(ies).`);
  }
  if (files.skills) {
    result.skills = parseSkillsCsv(files.skills);
    notes.push(`Read ${result.skills.length} skill(s).`);
  }
  if (notes.length === 0) notes.push("No recognizable LinkedIn CSVs were provided.");
  return result;
}

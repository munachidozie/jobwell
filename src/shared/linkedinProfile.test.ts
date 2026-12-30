import { describe, expect, it } from "vitest";
import {
  collateLinkedInExport,
  parseCsv,
  parseEducationCsv,
  parsePositionsCsv,
  parseProfileCsv,
  parseSkillsCsv,
} from "./linkedinProfile";

describe("parseCsv", () => {
  it("parses headers + rows, tolerating quoted commas", () => {
    const rows = parseCsv('Name,Role\n"Doe, Jane","CEO, Founder"');
    expect(rows).toHaveLength(1);
    expect(rows[0]["name"]).toBe("Doe, Jane");
    expect(rows[0]["role"]).toBe("CEO, Founder");
  });
  it("returns empty for header-only or empty input", () => {
    expect(parseCsv("")).toEqual([]);
    expect(parseCsv("just,headers")).toEqual([]);
  });
});

describe("parseProfileCsv", () => {
  it("builds a full name and pulls headline/location", () => {
    const csv =
      "First Name,Last Name,Headline,Geo Location\nMunachi,U.,Security Engineer,Lagos State";
    const p = parseProfileCsv(csv);
    expect(p.fullName).toBe("Munachi U.");
    expect(p.headline).toBe("Security Engineer");
    expect(p.location).toBe("Lagos State");
  });
});

describe("parsePositionsCsv", () => {
  it("maps company/title/dates and drops empties", () => {
    const csv =
      "Company Name,Title,Started On,Finished On\nParkway,IT Support Specialist,2022-10,2024-07\n,,,";
    const w = parsePositionsCsv(csv);
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({
      company: "Parkway",
      title: "IT Support Specialist",
      startDate: "2022-10",
      endDate: "2024-07",
    });
  });
  it("treats 'Present' as an open end date", () => {
    const csv = "Company Name,Title,Started On,Finished On\nParkway,SMS Manager,2025-10,Present";
    expect(parsePositionsCsv(csv)[0].endDate).toBe("");
  });
});

describe("parseEducationCsv", () => {
  it("combines degree and field of study", () => {
    const csv =
      "School Name,Degree Name,Field Of Study,Start Date,End Date\nAhmadu Bello University,B.Sc.,Computer Science,2019,2023";
    const e = parseEducationCsv(csv);
    expect(e[0].school).toBe("Ahmadu Bello University");
    expect(e[0].degree).toBe("B.Sc., Computer Science");
  });
});

describe("parseSkillsCsv", () => {
  it("reads the Name column", () => {
    expect(parseSkillsCsv("Name\nSQL\nProject Management")).toEqual([
      "SQL",
      "Project Management",
    ]);
  });
});

describe("collateLinkedInExport", () => {
  it("collates whatever files are present and notes them", () => {
    const result = collateLinkedInExport({
      profile: "First Name,Last Name\nMunachi,U.",
      skills: "Name\nSQL\nR (Programming Language)",
    });
    expect(result.fullName).toBe("Munachi U.");
    expect(result.skills).toContain("SQL");
    expect(result.education).toEqual([]);
    expect(result.notes.some((n) => n.includes("Profile.csv"))).toBe(true);
  });
  it("reports when nothing usable is given", () => {
    expect(collateLinkedInExport({}).notes[0]).toMatch(/no recognizable/i);
  });
});

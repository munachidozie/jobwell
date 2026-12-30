import { useState } from "react";
import type { EducationEntry, JobLevel, Profile, WorkEntry } from "@shared/types";
import { JobFunctionPicker } from "./JobFunctionPicker";

const LEVELS: JobLevel[] = ["intern", "entry", "mid", "senior", "staff", "lead"];

const emptyEducation = (): EducationEntry => ({ school: "", degree: "", startDate: "", endDate: "" });
const emptyWork = (): WorkEntry => ({ company: "", title: "", startDate: "", endDate: "", description: "" });

export function ProfileForm({
  profile,
  onSaved,
}: {
  profile: Profile | null;
  onSaved: () => void;
}) {
  const [jobFunctions, setJobFunctions] = useState<string[]>(profile?.jobFunction ?? []);
  const [level, setLevel] = useState<JobLevel>(profile?.level ?? "mid");
  const [location, setLocation] = useState(profile?.location ?? "");
  const [skills, setSkills] = useState(profile?.skills.join(", ") ?? "");
  const [industries, setIndustries] = useState(profile?.industries.join(", ") ?? "");
  const [years, setYears] = useState(profile?.yearsExperience ?? 3);
  const [baseCountry, setBaseCountry] = useState(profile?.baseCountry ?? "");
  const [workAuth, setWorkAuth] = useState(profile?.workAuthorizations.join(", ") ?? "");
  const [facts, setFacts] = useState<string[]>(profile?.supplementaryFacts ?? []);

  // Structured fields.
  const [fullName, setFullName] = useState(profile?.fullName ?? "");
  const [linkedinUrl, setLinkedinUrl] = useState(profile?.linkedinUrl ?? "");
  const [education, setEducation] = useState<EducationEntry[]>(profile?.education ?? []);
  const [workExperience, setWorkExperience] = useState<WorkEntry[]>(profile?.workExperience ?? []);

  const [saving, setSaving] = useState(false);

  async function removeFact(fact: string) {
    const updated = await window.jobwell.removeSupplementaryFact(fact);
    setFacts(updated?.supplementaryFacts ?? []);
    onSaved();
  }

  function parseList(s: string): string[] {
    return s.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  }

  async function save() {
    setSaving(true);
    await window.jobwell.saveProfile({
      jobFunction: jobFunctions,
      level,
      location,
      skills: parseList(skills),
      industries: parseList(industries),
      yearsExperience: Number(years),
      baseCountry: baseCountry.trim().toLowerCase(),
      workAuthorizations: parseList(workAuth),
      supplementaryFacts: facts,
      fullName: fullName.trim(),
      linkedinUrl: linkedinUrl.trim(),
      education: education.filter((e) => e.school.trim()),
      workExperience: workExperience.filter((w) => w.company.trim() || w.title.trim()),
    });
    setSaving(false);
    onSaved();
  }

  // Wipe every saved profile field back to empty. This only touches the
  // profile row — your resumes, jobs and saved facts elsewhere are untouched,
  // and nothing leaves the device.
  async function clearProfile() {
    const ok = window.confirm(
      "Clear your whole profile? This empties every field (name, location, " +
        "education, work experience, skills and saved facts). Your imported " +
        "resumes and jobs are not affected. This can't be undone.",
    );
    if (!ok) return;
    setSaving(true);
    await window.jobwell.saveProfile({
      jobFunction: [],
      level: "mid",
      location: "",
      skills: [],
      industries: [],
      yearsExperience: 0,
      baseCountry: "",
      workAuthorizations: [],
      supplementaryFacts: [],
      fullName: "",
      linkedinUrl: "",
      education: [],
      workExperience: [],
    });
    // Reset the local form state so the UI reflects the wipe immediately.
    setJobFunctions([]);
    setLevel("mid");
    setLocation("");
    setSkills("");
    setIndustries("");
    setYears(0);
    setBaseCountry("");
    setWorkAuth("");
    setFacts([]);
    setFullName("");
    setLinkedinUrl("");
    setEducation([]);
    setWorkExperience([]);
    setSaving(false);
    onSaved();
  }

  return (
    <div className="form">
      <h2>Your profile</h2>
      <p className="hint">
        Stored locally only. Match scores use these to rank jobs. Tip: import
        your resume(s) in the Resume tab, then use “Build profile from your
        resumes” there to fill these fields automatically. Nothing is uploaded.
      </p>

      {/* ---- Personal ---- */}
      <h3 className="section-head">Personal</h3>
      <label>
        Full name
        <input value={fullName} placeholder="e.g. Munachi U." onChange={(e) => setFullName(e.target.value)} />
      </label>
      <label>
        LinkedIn URL (optional)
        <input
          value={linkedinUrl}
          placeholder="https://www.linkedin.com/in/…"
          onChange={(e) => setLinkedinUrl(e.target.value)}
        />
      </label>
      <label>
        Location
        <input value={location} placeholder="e.g. Lagos, or Remote" onChange={(e) => setLocation(e.target.value)} />
      </label>
      <label>
        Base country (where you live now)
        <input value={baseCountry} placeholder="e.g. nigeria" onChange={(e) => setBaseCountry(e.target.value)} />
      </label>
      <p className="hint">
        Eligibility is judged from your base country. Change it if you relocate
        and the whole feed re-evaluates — nothing to rebuild.
      </p>
      <label>
        Work authorizations (comma-separated, optional)
        <input
          value={workAuth}
          placeholder="countries/regions you can already work in, e.g. eu, uk"
          onChange={(e) => setWorkAuth(e.target.value)}
        />
      </label>

      {/* ---- Target role ---- */}
      <h3 className="section-head">Target role</h3>
      <div className="field-label">Job function(s)</div>
      <JobFunctionPicker value={jobFunctions} onChange={setJobFunctions} />
      <p className="hint">
        Pick from the suggestions or type your own, then Enter. Add several if
        you're open to multiple roles — each job is scored against your
        best-matching one.
      </p>
      <label>
        Level
        <select value={level} onChange={(e) => setLevel(e.target.value as JobLevel)}>
          {LEVELS.map((l) => (
            <option key={l} value={l}>{l}</option>
          ))}
        </select>
      </label>
      <label>
        Years of experience
        <input type="number" min={0} max={40} value={years} onChange={(e) => setYears(Number(e.target.value))} />
      </label>
      <label>
        Industries (comma-separated)
        <input value={industries} placeholder="e.g. fintech, payments" onChange={(e) => setIndustries(e.target.value)} />
      </label>

      {/* ---- Education ---- */}
      <div className="row">
        <h3 className="section-head" style={{ flex: 1 }}>Education</h3>
        <button className="link" onClick={() => setEducation((c) => [...c, emptyEducation()])}>
          + Add
        </button>
      </div>
      {education.length === 0 && <p className="hint">No education added.</p>}
      {education.map((e, i) => (
        <div className="entry-card" key={i}>
          <div className="row">
            <input
              style={{ flex: 1 }}
              value={e.school}
              placeholder="School"
              onChange={(ev) => setEducation((c) => c.map((x, j) => (j === i ? { ...x, school: ev.target.value } : x)))}
            />
            <button className="link-danger" onClick={() => setEducation((c) => c.filter((_, j) => j !== i))}>
              Remove
            </button>
          </div>
          <input
            value={e.degree}
            placeholder="Degree / field (e.g. B.Sc. Computer Science)"
            onChange={(ev) => setEducation((c) => c.map((x, j) => (j === i ? { ...x, degree: ev.target.value } : x)))}
          />
          <div className="row">
            <input
              value={e.startDate}
              placeholder="Start (e.g. 2019)"
              onChange={(ev) => setEducation((c) => c.map((x, j) => (j === i ? { ...x, startDate: ev.target.value } : x)))}
            />
            <input
              value={e.endDate}
              placeholder="End (blank = present)"
              onChange={(ev) => setEducation((c) => c.map((x, j) => (j === i ? { ...x, endDate: ev.target.value } : x)))}
            />
          </div>
        </div>
      ))}

      {/* ---- Work experience ---- */}
      <div className="row">
        <h3 className="section-head" style={{ flex: 1 }}>Work experience</h3>
        <button className="link" onClick={() => setWorkExperience((c) => [...c, emptyWork()])}>
          + Add
        </button>
      </div>
      {workExperience.length === 0 && <p className="hint">No work experience added.</p>}
      {workExperience.map((w, i) => (
        <div className="entry-card" key={i}>
          <div className="row">
            <input
              style={{ flex: 1 }}
              value={w.company}
              placeholder="Company"
              onChange={(ev) => setWorkExperience((c) => c.map((x, j) => (j === i ? { ...x, company: ev.target.value } : x)))}
            />
            <button className="link-danger" onClick={() => setWorkExperience((c) => c.filter((_, j) => j !== i))}>
              Remove
            </button>
          </div>
          <input
            value={w.title}
            placeholder="Title (e.g. IT Support Specialist)"
            onChange={(ev) => setWorkExperience((c) => c.map((x, j) => (j === i ? { ...x, title: ev.target.value } : x)))}
          />
          <div className="row">
            <input
              value={w.startDate}
              placeholder="Start (e.g. 2022-10)"
              onChange={(ev) => setWorkExperience((c) => c.map((x, j) => (j === i ? { ...x, startDate: ev.target.value } : x)))}
            />
            <input
              value={w.endDate}
              placeholder="End (blank = present)"
              onChange={(ev) => setWorkExperience((c) => c.map((x, j) => (j === i ? { ...x, endDate: ev.target.value } : x)))}
            />
          </div>
          <textarea
            rows={2}
            value={w.description}
            placeholder="What you did (optional)"
            onChange={(ev) => setWorkExperience((c) => c.map((x, j) => (j === i ? { ...x, description: ev.target.value } : x)))}
          />
        </div>
      ))}

      {/* ---- Skills ---- */}
      <h3 className="section-head">Skills</h3>
      <label>
        <input
          value={skills}
          placeholder="comma-separated, e.g. typescript, sql, incident response"
          onChange={(e) => setSkills(e.target.value)}
        />
      </label>

      {/* ---- Saved facts ---- */}
      <div className="saved-facts">
        <h3 className="section-head">Saved facts about you</h3>
        <p className="hint">
          True statements you saved while filling cover-letter gaps. The AI may
          use these, and they stop being flagged as gaps. Remove any that no
          longer apply.
        </p>
        {facts.length === 0 ? (
          <p className="hint">
            None yet. When a cover letter flags a gap, type the true fact and
            hit “Save to profile” to keep it here.
          </p>
        ) : (
          <ul className="fact-list">
            {facts.map((f) => (
              <li key={f}>
                <span>{f}</span>
                <button className="link-danger" onClick={() => removeFact(f)}>Remove</button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="row">
        <button className="primary" onClick={save} disabled={saving || jobFunctions.length === 0}>
          {saving ? "Saving…" : "Save profile"}
        </button>
        <button className="ghost" onClick={clearProfile} disabled={saving}>
          Clear profile
        </button>
      </div>
    </div>
  );
}

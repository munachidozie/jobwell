import { useEffect, useState } from "react";
import type {
  ProfileSuggestion,
  Resume,
  ResumeAnalysis,
  TailorResult,
} from "@shared/types";

export function ResumePanel({ onProfileChanged }: { onProfileChanged?: () => void }) {
  const [resumes, setResumes] = useState<Resume[]>([]);
  const [analysis, setAnalysis] = useState<ResumeAnalysis | null>(null);
  const [tailor, setTailor] = useState<TailorResult | null>(null);
  const [busy, setBusy] = useState(false);

  // AI profile-suggestion state (opt-in; user confirms before anything saves).
  const [suggesting, setSuggesting] = useState(false);
  const [suggestMsg, setSuggestMsg] = useState("");
  const [suggestion, setSuggestion] = useState<ProfileSuggestion | null>(null);

  async function load() {
    const list = await window.jobwell.listResumes();
    setResumes(list);
    setAnalysis(list.length > 0 ? await window.jobwell.analyzeResume() : null);
  }

  useEffect(() => {
    void load();
  }, []);

  async function importResume() {
    setBusy(true);
    const r = await window.jobwell.importResume();
    setBusy(false);
    if (r) {
      setTailor(null);
      await load();
    }
  }

  async function removeResume(id: number) {
    await window.jobwell.deleteResume(id);
    setTailor(null);
    await load();
  }

  async function tailorFor(jobId: string) {
    setTailor(await window.jobwell.tailorForJob(jobId));
  }

  async function suggest() {
    setSuggesting(true);
    setSuggestMsg("");
    setSuggestion(null);
    try {
      const res = await window.jobwell.suggestProfileFromResumes();
      if (!res.ok) {
        setSuggestMsg(res.error ?? "Couldn't generate suggestions.");
        return;
      }
      setSuggestion(res);
      setSuggestMsg(
        "Review the suggestions below. “Apply to profile” fills in your profile — you can edit anything in the Profile tab afterward. Nothing is added until you click.",
      );
    } catch (e) {
      setSuggestMsg(`Suggestion failed: ${String(e)}`);
    } finally {
      setSuggesting(false);
    }
  }

  // Apply the whole suggestion to the profile: fill empty personal fields,
  // merge skills/functions (de-duped), and append education/work entries. Then
  // save. Creates a profile from the suggestion if none exists yet, so "Build
  // profile from resumes" works as a first-run path too.
  async function applyAll() {
    if (!suggestion) return;
    const existing = await window.jobwell.getProfile();
    const base =
      existing ?? {
        jobFunction: [] as string[],
        level: "mid" as const,
        location: "",
        skills: [] as string[],
        industries: [] as string[],
        yearsExperience: 3,
        baseCountry: "",
        workAuthorizations: [] as string[],
        supplementaryFacts: [] as string[],
        fullName: "",
        linkedinUrl: "",
        education: [],
        workExperience: [],
      };

    const mergeList = (cur: string[], add: string[], lower = false) => {
      const norm = (x: string) => (lower ? x.toLowerCase() : x).trim();
      const have = new Set(cur.map((x) => norm(x).toLowerCase()));
      const out = [...cur];
      for (const a of add) {
        const n = norm(a);
        if (n && !have.has(n.toLowerCase())) {
          have.add(n.toLowerCase());
          out.push(n);
        }
      }
      return out;
    };

    // De-dupe structured entries so the same school/job mentioned across
    // several resumes shows once. Match case-insensitively on the identifying
    // fields (school+degree for education, company+title for work).
    const eduKey = (e: { school: string; degree: string }) =>
      `${e.school.toLowerCase().trim()}|${e.degree.toLowerCase().trim()}`;
    const workKey = (w: { company: string; title: string }) =>
      `${w.company.toLowerCase().trim()}|${w.title.toLowerCase().trim()}`;

    const mergeEntries = <T,>(cur: T[], add: T[], keyOf: (x: T) => string): T[] => {
      const seen = new Set(cur.map(keyOf));
      const out = [...cur];
      for (const a of add) {
        const k = keyOf(a);
        if (!seen.has(k)) {
          seen.add(k);
          out.push(a);
        }
      }
      return out;
    };

    const { id: _id, ...rest } = base as { id?: number } & typeof base;
    await window.jobwell.saveProfile({
      ...rest,
      fullName: rest.fullName || suggestion.fullName,
      location: rest.location || suggestion.location,
      skills: mergeList(rest.skills, suggestion.skills, true),
      jobFunction: mergeList(rest.jobFunction, suggestion.jobFunctions),
      education: mergeEntries(rest.education, suggestion.education, eduKey),
      workExperience: mergeEntries(rest.workExperience, suggestion.workExperience, workKey),
    });
    setSuggestion(null);
    setSuggestMsg("Applied to your profile. Open the Profile tab to review or edit.");
    onProfileChanged?.();
  }

  const r = analysis?.readability;

  return (
    <div className="form" style={{ maxWidth: 760 }}>
      <div className="row">
        <h2 style={{ flex: 1 }}>Resumes</h2>
        <button className="primary" onClick={importResume} disabled={busy}>
          {busy ? "Importing…" : "+ Import resume"}
        </button>
      </div>
      <p className="hint">
        Add several resumes — JobWell pools their content into one richer picture
        of you. Cover letters, tailoring, interview prep and the truth check all
        draw on everything across your resumes. PDF, Word (.docx) and text are
        supported. Nothing leaves your machine.
      </p>

      {resumes.length === 0 ? (
        <div className="empty">
          <p>No resumes imported yet.</p>
          <p className="hint">Import a PDF, Word (.docx) or text file to get started.</p>
        </div>
      ) : (
        <ul className="resume-list">
          {resumes.map((res) => (
            <li key={res.id}>
              <div>
                <strong>{res.fileName}</strong>
                <span className="hint">
                  {" "}
                  · {Math.round(res.text.length / 1000)}k chars ·{" "}
                  {new Date(res.importedAt).toLocaleDateString()}
                </span>
              </div>
              <button className="link-danger" onClick={() => removeResume(res.id)}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}

      {resumes.length > 0 && (
        <div className="job" style={{ display: "block" }}>
          <h3>Build profile from your resumes</h3>
          <p className="hint">
            Let AI read across all your resumes and extract your details —
            personal info, education, work experience, skills and target roles.
            It's shown for you to review; nothing is added to your profile until
            you click “Apply”, and the truth check still governs anything used
            later. You can edit everything afterward in the Profile tab.
          </p>
          <button className="tab" onClick={suggest} disabled={suggesting}>
            {suggesting ? "Reading your resumes…" : "✨ Build profile from resumes"}
          </button>
          {suggestMsg && <p className="hint" style={{ marginTop: 8 }}>{suggestMsg}</p>}

          {suggestion && (
            <div style={{ marginTop: 10, display: "grid", gap: 10 }}>
              {(suggestion.fullName || suggestion.location) && (
                <div>
                  <h4>Personal</h4>
                  <div className="meta">
                    {suggestion.fullName && <span className="badge">{suggestion.fullName}</span>}
                    {suggestion.location && <span className="badge">{suggestion.location}</span>}
                  </div>
                </div>
              )}
              {suggestion.jobFunctions.length > 0 && (
                <div>
                  <h4>Job functions</h4>
                  <div className="chips">
                    {suggestion.jobFunctions.map((f) => (
                      <span key={f} className="chip">{f}</span>
                    ))}
                  </div>
                </div>
              )}
              {suggestion.workExperience.length > 0 && (
                <div>
                  <h4>Work experience ({suggestion.workExperience.length})</h4>
                  <ul className="hint" style={{ margin: 0 }}>
                    {suggestion.workExperience.map((w, i) => (
                      <li key={i}>
                        {w.title || "(role)"} — {w.company || "(company)"}{" "}
                        {w.startDate && `(${w.startDate}–${w.endDate || "present"})`}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {suggestion.education.length > 0 && (
                <div>
                  <h4>Education ({suggestion.education.length})</h4>
                  <ul className="hint" style={{ margin: 0 }}>
                    {suggestion.education.map((e, i) => (
                      <li key={i}>
                        {e.degree && `${e.degree} — `}{e.school}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {suggestion.skills.length > 0 && (
                <div>
                  <h4>Skills ({suggestion.skills.length})</h4>
                  <div className="chips">
                    {suggestion.skills.map((sk) => (
                      <span key={sk} className="chip">{sk}</span>
                    ))}
                  </div>
                </div>
              )}
              <div className="row" style={{ gap: 8 }}>
                <button className="primary" onClick={applyAll}>
                  Apply to profile
                </button>
                <button className="tab" onClick={() => setSuggestion(null)}>
                  Discard
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {r && (
        <div className="job">
          <div>
            <h3>Readability (across all resumes)</h3>
            <div className="meta">
              <span className="badge">{r.words} words</span>
              <span className="badge">{r.sentences} sentences</span>
              <span className="badge">{r.avgWordsPerSentence} words/sentence</span>
              <span className="badge">grade {r.grade}</span>
            </div>
            <p className="hint">{r.note}</p>
          </div>
        </div>
      )}

      {analysis && analysis.topGaps.length > 0 && (
        <>
          <h3>Keyword gaps by job</h3>
          <p className="hint">
            How well your resumes cover each job's keywords. "Tailor" reorders
            your own lines by relevance — it never invents anything.
          </p>
          {analysis.topGaps.map((g) => (
            <div className="job" key={g.jobId}>
              <div>
                <h3>
                  {g.title} · {g.company}
                </h3>
                <div className="meta">
                  <span className="badge">
                    {Math.round(g.coverage * 100)}% keyword coverage
                  </span>
                </div>
                {g.missing.length > 0 && (
                  <p className="hint">Missing: {g.missing.join(", ")}</p>
                )}
              </div>
              <div className="score">
                <button className="tab" onClick={() => tailorFor(g.jobId)}>
                  Tailor
                </button>
              </div>
            </div>
          ))}
        </>
      )}

      {tailor && (
        <div className="job" style={{ display: "block" }}>
          <h3>Tailoring suggestion</h3>
          <p className="hint">{tailor.disclaimer}</p>
          <h4>Your most relevant lines (verbatim)</h4>
          {tailor.prioritizedLines.length === 0 ? (
            <p className="hint">
              None of your resume lines overlap this job's keywords.
            </p>
          ) : (
            <ul>
              {tailor.prioritizedLines.map((l, i) => (
                <li key={i}>
                  {l.line}{" "}
                  <span className="hint">({l.matchedKeywords.join(", ")})</span>
                </li>
              ))}
            </ul>
          )}
          {tailor.gapsToConsider.length > 0 && (
            <>
              <h4>Honest gaps to consider</h4>
              <p className="hint">
                Only add these if they are genuinely true of you:{" "}
                {tailor.gapsToConsider.join(", ")}
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}

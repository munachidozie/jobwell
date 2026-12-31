import { useMemo, useState } from "react";
import type {
  JobWithMatch,
  MockInterviewSetup,
  MockInterviewStep,
  MockTurn,
} from "@shared/types";

type Phase = "setup" | "running" | "done";
type Focus = MockInterviewSetup["focus"];

const DEFAULT_QUESTIONS = 5;
const QUESTION_COUNTS = [3, 5, 8, 10];

const FOCUS_OPTIONS: { value: Focus; label: string }[] = [
  { value: "mixed", label: "Mixed" },
  { value: "behavioral", label: "Behavioral" },
  { value: "technical", label: "Technical" },
];

// A top-level interactive mock interview. The AI role-plays an interviewer for
// a role you pick (a tracked job or a free-typed role), asking one question at
// a time, giving brief honest feedback, then a wrap-up. Everything is grounded
// in your real resume/profile and truth-gated — no invented experience. Needs
// an AI provider configured in Settings; nothing is stored by the creator.
export function Interview({ jobs }: { jobs: JobWithMatch[] }) {
  const [phase, setPhase] = useState<Phase>("setup");

  // Setup fields.
  const [jobId, setJobId] = useState<string>("");
  const [role, setRole] = useState("");
  const [company, setCompany] = useState("");
  const [focus, setFocus] = useState<Focus>("mixed");
  const [count, setCount] = useState<number>(DEFAULT_QUESTIONS);

  // Running state.
  const [transcript, setTranscript] = useState<MockTurn[]>([]);
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [summary, setSummary] = useState<MockInterviewStep["summary"] | null>(null);
  const [violations, setViolations] = useState<string[]>([]);
  const [askedCount, setAskedCount] = useState(0);

  // Jobs worth offering in the picker: prefer tracked ones, else any in feed.
  const pickable = useMemo(() => {
    const tracked = jobs.filter((j) => j.application);
    return (tracked.length ? tracked : jobs).slice(0, 100);
  }, [jobs]);

  const setup: MockInterviewSetup = {
    jobId: jobId || undefined,
    role: role.trim(),
    company: company.trim() || undefined,
    focus,
    totalQuestions: count,
  };

  // When a job is chosen, prefill role/company from it (user can still edit).
  function onPickJob(id: string) {
    setJobId(id);
    const j = pickable.find((x) => x.job.id === id);
    if (j) {
      setRole(j.job.title);
      setCompany(j.job.company);
    }
  }

  async function runTurn(nextTranscript: MockTurn[]) {
    setBusy(true);
    setError("");
    try {
      const step = await window.jobwell.mockInterviewTurn(setup, nextTranscript);
      if (!step.ok) {
        setError(step.error ?? "Something went wrong. Try again.");
        return;
      }
      setViolations((step.truthViolations ?? []).map((v) => v.value));
      if (step.done) {
        setSummary(step.summary ?? null);
        setPhase("done");
        return;
      }
      setAskedCount(step.questionNumber);
      setTranscript([...nextTranscript, { role: "interviewer", text: step.question }]);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function start() {
    if (!setup.role) {
      setError("Enter the role you want to practice for.");
      return;
    }
    setTranscript([]);
    setSummary(null);
    setViolations([]);
    setAskedCount(0);
    setPhase("running");
    await runTurn([]);
  }

  async function submitAnswer() {
    const text = answer.trim();
    if (!text || busy) return;
    const next = [...transcript, { role: "candidate" as const, text }];
    setTranscript(next);
    setAnswer("");
    await runTurn(next);
  }

  function restart() {
    setPhase("setup");
    setTranscript([]);
    setAnswer("");
    setSummary(null);
    setViolations([]);
    setError("");
    setAskedCount(0);
  }

  return (
    <div className="form" style={{ maxWidth: 820 }}>
      <h2>Mock interview</h2>
      <p className="hint">
        Practice with an AI interviewer for any role. It asks one question at a
        time, gives brief feedback, then a summary. Questions are realistic
        practice, not leaked or guaranteed real questions. Feedback uses only
        what's in your resume and profile — it won't invent experience. Requires
        an AI provider in Settings; nothing is stored by anyone but you.
      </p>

      {/* ---------- Setup ---------- */}
      {phase === "setup" && (
        <div className="job" style={{ display: "block" }}>
          <h3>What are you interviewing for?</h3>

          {pickable.length > 0 && (
            <label>
              Base it on one of your jobs (optional)
              <select value={jobId} onChange={(e) => onPickJob(e.target.value)}>
                <option value="">— None (type a role below) —</option>
                {pickable.map((j) => (
                  <option key={j.job.id} value={j.job.id}>
                    {j.job.title} @ {j.job.company}
                  </option>
                ))}
              </select>
            </label>
          )}

          <label>
            Role
            <input
              value={role}
              placeholder="e.g. Backend Engineer"
              onChange={(e) => setRole(e.target.value)}
            />
          </label>
          <label>
            Company / context (optional)
            <input
              value={company}
              placeholder="e.g. a fintech startup"
              onChange={(e) => setCompany(e.target.value)}
            />
          </label>
          <label>
            Focus
            <select value={focus} onChange={(e) => setFocus(e.target.value as Focus)}>
              {FOCUS_OPTIONS.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Number of questions
            <select value={count} onChange={(e) => setCount(Number(e.target.value))}>
              {QUESTION_COUNTS.map((n) => (
                <option key={n} value={n}>
                  {n} questions
                </option>
              ))}
            </select>
          </label>

          {error && (
            <p className="hint" style={{ color: "var(--danger)" }}>{error}</p>
          )}
          <button className="primary" onClick={start} disabled={busy || !role.trim()}>
            {busy ? "Starting…" : "Start interview"}
          </button>
        </div>
      )}

      {/* ---------- Running ---------- */}
      {phase === "running" && (
        <div className="job" style={{ display: "block" }}>
          <div className="row" style={{ marginBottom: 10 }}>
            <span className="badge">
              {role}
              {company ? ` · ${company}` : ""}
            </span>
            <span className="badge">
              Question {Math.max(askedCount, 1)} of {count}
            </span>
            <span className="spacer" />
            <button className="tab" onClick={restart} disabled={busy}>
              End
            </button>
          </div>

          <div className="mock-transcript">
            {transcript.map((t, i) => (
              <div
                key={i}
                className={`mock-turn ${t.role === "interviewer" ? "mock-q" : "mock-a"}`}
              >
                <span className="mock-who">
                  {t.role === "interviewer" ? "Interviewer" : "You"}
                </span>
                <span>{t.text}</span>
              </div>
            ))}
            {busy && <p className="hint">Thinking…</p>}
          </div>

          {violations.length > 0 && (
            <p className="truth-warn" style={{ marginTop: 8 }}>
              ⚠️ The interviewer referenced things not in your resume (
              {violations.join(", ")}). Treat those as hypothetical only.
            </p>
          )}

          {error && (
            <p className="hint" style={{ color: "var(--danger)" }}>{error}</p>
          )}

          <textarea
            rows={4}
            style={{ width: "100%", marginTop: 10 }}
            value={answer}
            placeholder="Type your answer…"
            disabled={busy}
            onChange={(e) => setAnswer(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void submitAnswer();
            }}
          />
          <div className="row" style={{ marginTop: 8 }}>
            <button
              className="primary"
              onClick={submitAnswer}
              disabled={busy || !answer.trim()}
            >
              {busy ? "Sending…" : "Send answer"}
            </button>
            <span className="hint">Ctrl/⌘+Enter to send</span>
          </div>
        </div>
      )}

      {/* ---------- Summary ---------- */}
      {phase === "done" && (
        <div className="job" style={{ display: "block" }}>
          <h3>Interview summary</h3>
          <p className="hint">
            {role}
            {company ? ` · ${company}` : ""}
          </p>

          {summary && (
            <>
              {summary.strengths.length > 0 && (
                <>
                  <h4>Strengths</h4>
                  <ul>
                    {summary.strengths.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ul>
                </>
              )}
              {summary.improvements.length > 0 && (
                <>
                  <h4>To improve</h4>
                  <ul>
                    {summary.improvements.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ul>
                </>
              )}
              {summary.talkingPoints.length > 0 && (
                <>
                  <h4>Talking points for next time</h4>
                  <p className="hint">
                    Grounded in your resume. Use these as honest anchors.
                  </p>
                  <ul>
                    {summary.talkingPoints.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ul>
                </>
              )}
            </>
          )}

          {violations.length > 0 && (
            <p className="truth-warn" style={{ marginTop: 8 }}>
              ⚠️ Some points mention things not in your resume (
              {violations.join(", ")}). Only use them if they're genuinely true
              of you.
            </p>
          )}

          <div className="row" style={{ marginTop: 12 }}>
            <button className="primary" onClick={restart}>
              New interview
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

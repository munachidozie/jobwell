import type { InterviewQuestion, InterviewQuestionKind } from "./types";

const VALID_KINDS: InterviewQuestionKind[] = [
  "behavioral",
  "technical",
  "role-specific",
  "about-you",
];

// Parse the model's interview-prep JSON defensively. Models often wrap JSON in
// prose or markdown fences, so we extract the first {...} block and validate the
// shape. Returns null when nothing usable is found. Pure and testable.
export function parseInterviewJson(
  text: string,
): { questions: InterviewQuestion[]; talkingPoints: string[] } | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  let obj: unknown;
  try {
    obj = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  if (typeof obj !== "object" || obj === null) return null;
  const rec = obj as Record<string, unknown>;

  const rawQuestions = Array.isArray(rec.questions) ? rec.questions : [];
  const questions: InterviewQuestion[] = [];
  for (const q of rawQuestions) {
    if (typeof q !== "object" || q === null) continue;
    const qr = q as Record<string, unknown>;
    const question = typeof qr.question === "string" ? qr.question.trim() : "";
    if (!question) continue;
    const kind = VALID_KINDS.includes(qr.kind as InterviewQuestionKind)
      ? (qr.kind as InterviewQuestionKind)
      : "role-specific";
    const rationale = typeof qr.rationale === "string" ? qr.rationale.trim() : "";
    questions.push({ kind, question, rationale });
  }

  const rawPoints = Array.isArray(rec.talkingPoints) ? rec.talkingPoints : [];
  const talkingPoints = rawPoints
    .filter((p): p is string => typeof p === "string")
    .map((p) => p.trim())
    .filter(Boolean);

  if (questions.length === 0 && talkingPoints.length === 0) return null;
  return { questions, talkingPoints };
}

import { describe, expect, it } from "vitest";
import { parseInterviewJson, parseMockStep } from "./interviewParse";

describe("parseInterviewJson", () => {
  it("parses questions and talking points, defaulting unknown kinds", () => {
    const out = parseInterviewJson(
      'Here you go: {"questions":[{"kind":"behavioral","question":"Tell me about a conflict.","rationale":"team role"},{"kind":"weird","question":"Why us?"}],"talkingPoints":["Led a team of 4."]} done',
    );
    expect(out).not.toBeNull();
    expect(out!.questions).toHaveLength(2);
    expect(out!.questions[0].kind).toBe("behavioral");
    expect(out!.questions[1].kind).toBe("role-specific"); // unknown -> default
    expect(out!.talkingPoints).toEqual(["Led a team of 4."]);
  });

  it("returns null when there is no JSON object", () => {
    expect(parseInterviewJson("no json here")).toBeNull();
  });

  it("drops questions with no question text", () => {
    const out = parseInterviewJson('{"questions":[{"kind":"technical","question":""}],"talkingPoints":[]}');
    expect(out).toBeNull();
  });
});

describe("parseMockStep", () => {
  it("parses a continue step with a question", () => {
    const out = parseMockStep('{"done":false,"question":"Good start. What was your role?"}');
    expect(out).toEqual({
      done: false,
      question: "Good start. What was your role?",
    });
  });

  it("tolerates prose/markdown around the JSON", () => {
    const out = parseMockStep(
      '```json\n{"done":false,"question":"Next: describe a failure."}\n```',
    );
    expect(out?.done).toBe(false);
    expect(out?.question).toBe("Next: describe a failure.");
  });

  it("parses a done step with a summary, filtering non-strings", () => {
    const out = parseMockStep(
      '{"done":true,"summary":{"strengths":["Clear STAR answers",42],"improvements":["Be more concise"],"talkingPoints":["Shipped X on time"]}}',
    );
    expect(out?.done).toBe(true);
    expect(out?.summary?.strengths).toEqual(["Clear STAR answers"]);
    expect(out?.summary?.improvements).toEqual(["Be more concise"]);
    expect(out?.summary?.talkingPoints).toEqual(["Shipped X on time"]);
  });

  it("done step with missing summary yields empty arrays, not a crash", () => {
    const out = parseMockStep('{"done":true}');
    expect(out?.done).toBe(true);
    expect(out?.summary).toEqual({ strengths: [], improvements: [], talkingPoints: [] });
  });

  it("returns null for a continue step with no question", () => {
    expect(parseMockStep('{"done":false,"question":""}')).toBeNull();
  });

  it("returns null when there is no JSON", () => {
    expect(parseMockStep("the AI said something odd")).toBeNull();
  });
});

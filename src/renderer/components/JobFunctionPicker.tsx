import { useMemo, useState } from "react";
import { SUGGESTED_JOB_FUNCTIONS } from "@shared/synonyms";

// A chips/tag picker for job functions: selected roles show as removable tags,
// a text box adds custom entries (Enter or comma), and a list of suggestions
// (filtered by what you type) can be clicked to add. Mirrors the common
// "select or enter" pattern. Values keep their original casing.
export function JobFunctionPicker({
  value,
  onChange,
}: {
  value: string[];
  onChange: (next: string[]) => void;
}) {
  const [input, setInput] = useState("");

  const selectedLower = useMemo(
    () => new Set(value.map((v) => v.toLowerCase())),
    [value],
  );

  // Suggestions not already selected, narrowed by the current typed text.
  const suggestions = useMemo(() => {
    const q = input.trim().toLowerCase();
    return SUGGESTED_JOB_FUNCTIONS.filter(
      (s) =>
        !selectedLower.has(s.toLowerCase()) &&
        (q === "" || s.toLowerCase().includes(q)),
    );
  }, [input, selectedLower]);

  function add(role: string) {
    const trimmed = role.trim();
    if (!trimmed) return;
    if (selectedLower.has(trimmed.toLowerCase())) return; // no duplicates
    onChange([...value, trimmed]);
    setInput("");
  }

  function remove(role: string) {
    onChange(value.filter((r) => r !== role));
  }

  return (
    <div className="jf-picker">
      {/* Selected tags */}
      {value.length > 0 && (
        <div className="jf-tags">
          {value.map((role) => (
            <span className="jf-tag" key={role}>
              {role}
              <button
                type="button"
                className="jf-tag-x"
                aria-label={`Remove ${role}`}
                onClick={() => remove(role)}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}

      {/* Free-text entry */}
      <input
        className="filter-input"
        style={{ width: "100%" }}
        value={input}
        placeholder="Select a suggestion or type your own, then Enter"
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === ",") {
            e.preventDefault();
            add(input);
          } else if (e.key === "Backspace" && input === "" && value.length > 0) {
            // Quick-remove the last tag when the box is empty.
            remove(value[value.length - 1]);
          }
        }}
      />

      {/* Suggestion chips */}
      {suggestions.length > 0 && (
        <div className="jf-suggestions">
          {suggestions.slice(0, 24).map((s) => (
            <button
              type="button"
              key={s}
              className="chip"
              onClick={() => add(s)}
            >
              + {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

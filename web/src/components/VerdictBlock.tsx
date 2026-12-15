import { useEffect, useState } from "react";
import type { Evaluation, Run, RunVerdict } from "@shared/types";
import { api, errorMessage } from "../api";
import { RUN_VERDICT_LOOK, canJudge } from "../status";
import { StatusTag } from "./StatusTag";

/** Who made the verdict, in one or two short sentences. */
function sourceLine(run: Run): string {
  const review = run.review;
  if (!review) return "";
  if (review.by === "rules") return "Worked out from the score alone. No model read the trace.";
  if (review.by === "you") {
    const suggested = review.suggested && review.suggested !== review.verdict ? ` The app suggested ${RUN_VERDICT_LOOK[review.suggested].label}.` : "";
    return `Set by you.${suggested}`;
  }
  return `Suggested by ${review.by}.`;
}

/** The verdicts that fit the score. The server refuses the others. */
function choicesFor(run: Run): RunVerdict[] {
  if (run.reward === null || run.status === "error") return ["invalid"];
  return run.status === "passed" ? ["true_pass", "false_pass", "invalid"] : ["true_fail", "false_fail", "invalid"];
}

interface Props {
  run: Run;
  /** True while the models are still running. Verdicts can only be changed after that. */
  evalLive: boolean;
  /** Called with the refreshed evaluation after a verdict is saved. */
  onEvaluation: (evaluation: Evaluation) => void;
}

/** Does the score reflect what the agent did? The app's suggestion, and a way to overrule it. */
export function VerdictBlock({ run, evalLive, onEvaluation }: Props) {
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState<RunVerdict | null>(null);
  const [error, setError] = useState<string | null>(null);
  const review = run.review;
  const judgeable = canJudge(run.status);

  useEffect(() => {
    setNote("");
    setError(null);
  }, [run.id]);

  if (!review && !judgeable) return null;

  const choose = async (verdict: RunVerdict) => {
    setSaving(verdict);
    setError(null);
    try {
      const { evaluation } = await api.setRunVerdict(run.id, verdict, note.trim() || undefined);
      onEvaluation(evaluation);
      setNote("");
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setSaving(null);
    }
  };

  return (
    <section className="vblock" aria-labelledby="drawer-verdict">
      <h3 id="drawer-verdict" className="section-title">
        Verdict
      </h3>
      {review ? (
        <>
          <p className="vblock-tag">
            <StatusTag look={RUN_VERDICT_LOOK[review.verdict]} />
          </p>
          {review.why && <p className="vblock-why">{review.why}</p>}
          {review.evidence && <blockquote className="vblock-evidence">{review.evidence}</blockquote>}
          {review.flags.length > 0 && (
            <ul className="plain-list vblock-flags">
              {review.flags.map((flag, index) => (
                <li key={index}>{flag}</li>
              ))}
            </ul>
          )}
          <p className="vblock-by">{sourceLine(run)}</p>
        </>
      ) : (
        <p className="muted">{evalLive ? "The verdict comes once all the runs have finished." : "This run has no verdict yet."}</p>
      )}

      <p className="vblock-own">Realm wants the verdict and the reason in your own words. Use this as a starting point, then check the trace.</p>

      {judgeable && !evalLive && (
        <div className="vblock-change">
          <div className="field">
            <label htmlFor="verdict-note">Change the verdict. Your reason, if you want to add one</label>
            <input id="verdict-note" value={note} maxLength={1000} disabled={saving !== null} onChange={(event) => setNote(event.target.value)} />
          </div>
          <div className="vblock-buttons">
            {choicesFor(run).map((verdict) => {
              const current = review?.verdict === verdict;
              return (
                <button
                  key={verdict}
                  type="button"
                  className={`btn btn-small${current ? " is-current" : ""}`}
                  aria-pressed={current}
                  disabled={saving !== null}
                  onClick={() => void choose(verdict)}
                >
                  {saving === verdict ? "Saving" : RUN_VERDICT_LOOK[verdict].label}
                </button>
              );
            })}
          </div>
          {error && (
            <p className="vblock-error tone-nogo" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
      {judgeable && evalLive && <p className="muted small">You can change the verdict once all the runs have finished.</p>}
    </section>
  );
}

import type { EvaluationSummary } from "@shared/types";
import { describeEvaluation } from "../status";
import { StatusTag } from "./StatusTag";

/** The state of one battery in a list: a tag, a short line, and a small progress bar while live. */
export function EvalLine({ evaluation }: { evaluation: EvaluationSummary | null }) {
  if (!evaluation) return <span className="muted">Not run yet</span>;
  const state = describeEvaluation(evaluation);
  const showBar = evaluation.status === "running" && evaluation.total > 0;
  return (
    <span className="eval-line">
      <StatusTag look={state} />
      {state.detail && <span className="eval-detail">{state.detail}</span>}
      {showBar && (
        <span className="meter meter-thin" aria-hidden="true">
          <span className="meter-fill" style={{ width: `${Math.round((evaluation.finished / evaluation.total) * 100)}%` }} />
        </span>
      )}
    </span>
  );
}

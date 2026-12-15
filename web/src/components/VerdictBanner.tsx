import type { Evaluation } from "@shared/types";
import { plural } from "../format";
import type { StatusLook } from "../status";
import { DIFFICULTY_LABEL, VERDICT_LOOK, stepPercent, stepText, wasNotRun } from "../status";
import { ConfirmButton } from "./ConfirmButton";
import { Glyph } from "./Glyph";

interface Outcome {
  look: StatusLook;
  headline: string;
  /** Short facts under the headline. The first is shown strong. */
  facts: string[];
  /** Failed sanity checks, shown in full so nobody has to click to learn why. */
  reasons: { label: string; detail: string }[];
}

const RAN = new Set(["passed", "failed", "error", "timeout"]);

/** Works out the one answer a finished battery gives, from what the server actually stores. */
function outcomeOf(evaluation: Evaluation): Outcome {
  const { report, runs, checks } = evaluation;
  const failedChecks = checks.filter((check) => check.status === "failed");
  const reasons = failedChecks.map((check) => ({ label: check.label, detail: check.detail ?? "It failed without saying why." }));
  const ran = runs.filter((run) => RAN.has(run.status)).length;
  const incomplete = runs.filter((run) => run.status === "error").length;

  if (evaluation.status === "cancelled") {
    return {
      look: { label: "Cancelled", tone: "idle", glyph: "skip" },
      headline: "This battery was cancelled.",
      facts: ran > 0 ? [`${ran} of ${evaluation.total} attempts finished before that`, `${evaluation.passed} passed`] : ["No attempt had finished."],
      reasons,
    };
  }

  if (evaluation.status === "failed") {
    return {
      look: failedChecks.length > 0 ? VERDICT_LOOK.broken : { label: "Did not finish", tone: "nogo", glyph: "cross" },
      headline: evaluation.error || "This battery stopped before it could finish.",
      facts: [],
      reasons,
    };
  }

  // A sanity check failed, so the server never started the attempts.
  if (failedChecks.length > 0 && runs.every((run) => wasNotRun(run, evaluation.status))) {
    return {
      look: VERDICT_LOOK.broken,
      headline:
        failedChecks.length === 1
          ? "The task itself failed a sanity check, so no attempts were run."
          : `The task itself failed ${failedChecks.length} sanity checks, so no attempts were run.`,
      facts: ["Fix the task, then run the battery again."],
      reasons,
    };
  }

  if (!report) {
    return {
      look: { label: "Finished", tone: "idle", glyph: "check" },
      headline: evaluation.error || "This battery finished, but no report was written.",
      facts: [`${evaluation.passed} of ${evaluation.total} attempts passed`],
      reasons,
    };
  }

  const facts = [`${evaluation.passed} of ${evaluation.total} attempts passed`];
  if (incomplete > 0) facts.push(`${plural(incomplete, "attempt")} did not finish`);
  const difficulty = DIFFICULTY_LABEL[report.difficulty];
  if (difficulty && ran > 0) facts.push(`Difficulty from these results: ${difficulty}`);
  return { look: VERDICT_LOOK[report.verdict] ?? VERDICT_LOOK.needs_work, headline: report.headline || "The battery finished.", facts, reasons };
}

/** The answer at the top of a finished battery: one word, one sentence, and the score. */
export function VerdictBanner({ evaluation }: { evaluation: Evaluation }) {
  const { look, headline, facts, reasons } = outcomeOf(evaluation);
  return (
    <section className="verdict" aria-labelledby="verdict-title">
      <p className={`verdict-word tone-${look.tone}`}>
        <Glyph name={look.glyph} size={22} />
        {look.label}
      </p>
      <div className="verdict-text">
        <h2 id="verdict-title" className="verdict-headline">
          {headline}
        </h2>
        {reasons.length > 0 && (
          <ul className="verdict-reasons">
            {reasons.map((reason) => (
              <li key={reason.label}>
                <strong>{reason.label}: failed.</strong> {reason.detail}
              </li>
            ))}
          </ul>
        )}
        {facts.length > 0 && (
          <p className="verdict-score">
            {facts.map((fact, index) => (index === 0 ? <strong key={fact}>{fact}</strong> : <span key={fact}>{fact}</span>))}
          </p>
        )}
      </div>
    </section>
  );
}

interface ProgressProps {
  evaluation: Evaluation;
  /** True once Cancel was confirmed and the server is winding the attempts down. */
  stopping: boolean;
  onCancel: () => Promise<void>;
}

/** The same plate while the battery is still going: the current step, one bar, and Cancel. */
export function ProgressBanner({ evaluation, stopping, onCancel }: ProgressProps) {
  const percent = stepPercent(evaluation);
  return (
    <section className="verdict verdict-live" aria-label="Progress">
      <div className="verdict-text">
        <h2 className="verdict-headline" role="status">
          {stopping ? "Stopping the battery" : stepText(evaluation)}
        </h2>
        <div className="meter meter-on-dark" role="progressbar" aria-label="Battery progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
          <span className="meter-fill" style={{ width: `${percent}%` }} />
        </div>
      </div>
      {!stopping && (
        <ConfirmButton
          label="Cancel"
          prompt="Stop every attempt now?"
          confirmLabel="Stop the battery"
          cancelLabel="Keep running"
          className="btn btn-on-dark"
          onConfirm={onCancel}
        />
      )}
    </section>
  );
}

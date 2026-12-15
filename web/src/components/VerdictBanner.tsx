import type { Evaluation } from "@shared/types";
import { plural } from "../format";
import type { StatusLook } from "../status";
import { TIER_LABEL, VERDICT_LOOK, stepPercent, stepText, wasNotRun } from "../status";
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

/** Works out the one answer a finished evaluation gives, from what the server actually stores. */
function outcomeOf(evaluation: Evaluation): Outcome {
  const { report, runs, checks } = evaluation;
  const failedChecks = checks.filter((check) => check.status === "failed");
  const reasons = failedChecks.map((check) => ({ label: check.label, detail: check.detail ?? "It failed without saying why." }));
  const ran = runs.filter((run) => RAN.has(run.status)).length;
  const incomplete = runs.filter((run) => run.status === "error").length;

  if (evaluation.status === "cancelled") {
    return {
      look: { label: "Cancelled", tone: "idle", glyph: "skip" },
      headline: "These runs were cancelled.",
      facts: ran > 0 ? [`${ran} of ${evaluation.total} runs finished before that`, `${evaluation.passed} passed`] : ["No run had finished."],
      reasons,
    };
  }

  if (evaluation.status === "failed") {
    return {
      look: failedChecks.length > 0 ? VERDICT_LOOK.broken : { label: "Did not finish", tone: "nogo", glyph: "cross" },
      headline: evaluation.error || "The runs stopped before they could finish.",
      facts: [],
      reasons,
    };
  }

  // A sanity check failed, so the server never started the models.
  if (failedChecks.length > 0 && runs.every((run) => wasNotRun(run, evaluation.status))) {
    return {
      look: VERDICT_LOOK.broken,
      headline:
        failedChecks.length === 1
          ? "The task itself failed a sanity check, so no models were run."
          : `The task itself failed ${failedChecks.length} sanity checks, so no models were run.`,
      facts: ["Fix the task, then run it again."],
      reasons,
    };
  }

  if (!report) {
    return {
      look: { label: "Finished", tone: "idle", glyph: "check" },
      headline: evaluation.error || "The runs finished, but no report was written.",
      facts: [`${evaluation.passed} of ${evaluation.total} runs passed`],
      reasons,
    };
  }

  const facts: string[] = [];
  const tier = TIER_LABEL[report.tier];
  if (tier) facts.push(report.tier === "none" ? tier : `Tier: ${tier}`);
  if (ran > 0) {
    facts.push(`${evaluation.passed} of ${evaluation.total} runs passed`);
    facts.push(plural(report.genuinePasses, "genuine pass", "genuine passes"));
  }
  if (incomplete > 0) facts.push(`${plural(incomplete, "run")} did not finish`);
  return { look: VERDICT_LOOK[report.verdict] ?? VERDICT_LOOK.needs_work, headline: report.headline || "The runs finished.", facts, reasons };
}

/** The answer at the top once the runs are done: one word, one sentence, and the score. */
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
  /** True once Cancel was confirmed and the server is winding the runs down. */
  stopping: boolean;
  onCancel: () => Promise<void>;
}

/** The same plate while the runs are still going: the current step, one bar, and Cancel. */
export function ProgressBanner({ evaluation, stopping, onCancel }: ProgressProps) {
  const percent = stepPercent(evaluation);
  return (
    <section className="verdict verdict-live" aria-label="Progress">
      <div className="verdict-text">
        <h2 className="verdict-headline" role="status">
          {stopping ? "Stopping the runs" : stepText(evaluation)}
        </h2>
        <div className="meter meter-on-dark" role="progressbar" aria-label="Progress of the runs" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
          <span className="meter-fill" style={{ width: `${percent}%` }} />
        </div>
      </div>
      {!stopping && (
        <ConfirmButton
          label="Cancel"
          prompt="Stop every run now?"
          confirmLabel="Stop the runs"
          cancelLabel="Keep running"
          className="btn btn-on-dark"
          onConfirm={onCancel}
        />
      )}
    </section>
  );
}

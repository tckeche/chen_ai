import type { Evaluation, Report } from "@shared/types";
import { VERDICT_LOOK, stepPercent, stepText } from "../status";
import { ConfirmButton } from "./ConfirmButton";
import { Glyph } from "./Glyph";

/** The answer at the top of a finished battery: the verdict, one sentence, and the score. */
export function VerdictBanner({ report, passed, total }: { report: Report; passed: number; total: number }) {
  const look = VERDICT_LOOK[report.verdict];
  return (
    <section className="verdict" aria-labelledby="verdict-title">
      <p className={`verdict-word tone-${look.tone}`}>
        <Glyph name={look.glyph} size={22} />
        {look.label}
      </p>
      <div className="verdict-text">
        <h2 id="verdict-title" className="verdict-headline">
          {report.headline}
        </h2>
        <p className="verdict-score">
          <strong>
            {passed} of {total} passed
          </strong>
          <span>Reads as {report.difficulty}</span>
        </p>
      </div>
    </section>
  );
}

/** The same plate while the battery is still going: the current step, one bar, and Cancel. */
export function ProgressBanner({ evaluation, onCancel }: { evaluation: Evaluation; onCancel: () => Promise<void> }) {
  const percent = stepPercent(evaluation);
  return (
    <section className="verdict verdict-live" aria-label="Progress">
      <div className="verdict-text">
        <h2 className="verdict-headline" role="status">
          {stepText(evaluation)}
        </h2>
        <div className="meter meter-on-dark" role="progressbar" aria-label="Battery progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
          <span className="meter-fill" style={{ width: `${percent}%` }} />
        </div>
      </div>
      <ConfirmButton
        label="Cancel"
        prompt="Stop every attempt now?"
        confirmLabel="Stop the battery"
        cancelLabel="Keep running"
        className="btn btn-on-dark"
        onConfirm={onCancel}
      />
    </section>
  );
}

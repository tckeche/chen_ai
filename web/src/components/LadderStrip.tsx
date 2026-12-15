import { STAGE_STATE_LOOK } from "../status";
import type { LadderRow } from "../status";
import { StatusTag } from "./StatusTag";

/** What one stage's count says, in a few words. */
function countText(stage: LadderRow): string {
  if (stage.state === "locked") return "Not run";
  if (stage.state === "waiting") return "Not started";
  // Runs that gave no score do not count, so the total is the ones that did.
  const outOf = stage.state === "running" ? stage.planned : stage.valid;
  return `${stage.passed} of ${outOf} passed`;
}

/** Realm's ladder in three rows: who ran, how many passed, and whether that is within the limit. */
export function LadderStrip({ ladder }: { ladder: LadderRow[] }) {
  return (
    <ol className="ladder" aria-label="The ladder">
      {ladder.map((stage) => {
        const locked = stage.state === "locked" || stage.state === "waiting";
        return (
          <li key={stage.stage} className={`ladder-row${locked ? " is-locked" : ""}`}>
            <span className="ladder-stage">Stage {stage.stage}</span>
            <span className="ladder-main">
              <span className="ladder-models">{stage.label}</span>
              {stage.rule && <span className="ladder-rule">{stage.rule}</span>}
            </span>
            <span className="ladder-count">
              <strong>{countText(stage)}</strong>
              {!locked && stage.counts.length > 1 && (
                <span className="ladder-each">
                  {stage.counts.map((count) => `${count.label} ${count.passed} of ${stage.state === "running" ? count.planned : count.valid}`).join(", ")}
                </span>
              )}
            </span>
            <span className="ladder-state">
              <StatusTag look={STAGE_STATE_LOOK[stage.state]} />
            </span>
          </li>
        );
      })}
    </ol>
  );
}

import type { EvalStatus, Run } from "@shared/types";
import { elapsedMs, fmtDuration } from "../format";
import { useNow } from "../hooks/useNow";
import { RUN_VERDICT_LOOK, isLiveRun, runLook, wasNotRun } from "../status";
import { Glyph } from "./Glyph";

interface Group {
  slot: string;
  label: string;
  runs: Run[];
}

/** Group runs by model, keeping the order the server sent (weakest model first). */
export function groupRuns(runs: Run[]): Group[] {
  const groups: Group[] = [];
  for (const run of runs) {
    let group = groups.find((g) => g.slot === run.slot);
    if (!group) {
      group = { slot: run.slot, label: run.label, runs: [] };
      groups.push(group);
    }
    group.runs.push(run);
  }
  for (const group of groups) group.runs.sort((a, b) => a.attempt - b.attempt);
  return groups;
}

/** The one line under the status block: what it is doing, why it stopped, or how the tests went. */
function stripLine(run: Run, live: boolean): { text: string; kind: "tests" | "activity" | "error" | "quiet" } | null {
  if (live && run.lastActivity) return { text: run.lastActivity, kind: "activity" };
  if ((run.status === "error" || run.status === "timeout") && run.error) return { text: run.error, kind: "error" };
  if (run.tests.length > 0) {
    const passed = run.tests.filter((t) => t.status === "passed").length;
    return { text: `Tests ${passed} of ${run.tests.length}`, kind: "tests" };
  }
  if (run.status === "failed" || run.status === "passed") return { text: "No test results", kind: "quiet" };
  // Waiting, running without news yet, cancelled or never run: the block above says it all.
  return null;
}

function Strip({ run, evalStatus, now, selected, onSelect }: { run: Run; evalStatus: EvalStatus; now: number; selected: boolean; onSelect: () => void }) {
  // The verdict, once there is one, is what matters: it says whether the result is good news.
  const look = run.review ? RUN_VERDICT_LOOK[run.review.verdict] : runLook(run, evalStatus);
  const live = isLiveRun(run.status);
  const elapsed = elapsedMs(run.startedAt, run.finishedAt, live ? now : null);
  const line = stripLine(run, live);

  return (
    <li className="strip-cell">
      <button type="button" className={`strip tone-${look.tone}${selected ? " is-selected" : ""}`} aria-pressed={selected} onClick={onSelect}>
        <span className="strip-no">
          {run.label} run {run.attempt}
        </span>
        <span className={`lamp ${run.review ? `lamp-v-${run.review.verdict}` : `lamp-${run.status}`}`}>
          <Glyph name={look.glyph} size={26} />
          <span className="lamp-word">{look.label}</span>
        </span>
        {run.tries > 1 && (
          <span className="strip-verdict">
            <span className="strip-tries">second try</span>
          </span>
        )}
        <span className="strip-foot">
          {line && <span className={`strip-line strip-line-${line.kind}`}>{line.text}</span>}
          {elapsed !== null && <span className="strip-time">{fmtDuration(elapsed)}</span>}
        </span>
      </button>
    </li>
  );
}

interface Props {
  runs: Run[];
  /** The evaluation's status, to tell a run someone cancelled from one that was never run. */
  evalStatus: EvalStatus;
  selectedId: string | null;
  onSelect: (runId: string) => void;
}

/** Every run, one block per stage, weakest models first. A stage that never ran is one quiet line. */
export function BatteryRack({ runs, evalStatus, selectedId, onSelect }: Props) {
  const now = useNow(runs.some((run) => isLiveRun(run.status)));
  const stages = [...new Set(runs.map((run) => run.stage))].sort((a, b) => a - b);

  return (
    <div className="rack">
      {stages.map((stage) => {
        const groups = groupRuns(runs.filter((run) => run.stage === stage));
        const mine = groups.flatMap((group) => group.runs);
        const locked = mine.every((run) => wasNotRun(run, evalStatus));
        const titleId = `stage-${stage}-title`;
        return (
          <section key={stage} className="rack-stage" aria-labelledby={titleId}>
            <h3 id={titleId} className="rack-title">
              Stage {stage}: {groups.map((group) => group.label).join(" + ")}
            </h3>
            {locked ? (
              <p className="rack-locked">{mine[0]?.error || "Not run."}</p>
            ) : (
              <ol className="rack-strips">
                {mine.map((run) => (
                  <Strip key={run.id} run={run} evalStatus={evalStatus} now={now} selected={run.id === selectedId} onSelect={() => onSelect(run.id)} />
                ))}
              </ol>
            )}
          </section>
        );
      })}
    </div>
  );
}

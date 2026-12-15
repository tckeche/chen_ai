import type { EvalStatus, Run } from "@shared/types";
import { elapsedMs, fmtDuration } from "../format";
import { useNow } from "../hooks/useNow";
import { isLiveRun, runLook } from "../status";
import { Glyph } from "./Glyph";

interface Group {
  slot: string;
  label: string;
  runs: Run[];
}

/** Group attempts by lineup slot, keeping the order the server sent (weakest model first). */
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
  const look = runLook(run, evalStatus);
  const live = isLiveRun(run.status);
  const elapsed = elapsedMs(run.startedAt, run.finishedAt, live ? now : null);
  const line = stripLine(run, live);

  return (
    <li className="strip-cell">
      <button type="button" className={`strip tone-${look.tone}${selected ? " is-selected" : ""}`} aria-pressed={selected} onClick={onSelect}>
        <span className="strip-no">
          {run.label} attempt {run.attempt}
        </span>
        <span className={`lamp lamp-${run.status}`}>
          <Glyph name={look.glyph} size={26} />
          <span className="lamp-word">{look.label}</span>
        </span>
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
  /** The battery's status, to tell an attempt someone cancelled from one that was never run. */
  evalStatus: EvalStatus;
  selectedId: string | null;
  onSelect: (runId: string) => void;
}

/**
 * The signature view: every attempt side by side, weakest model on the left,
 * each group of attempts under a bracket carrying the model's name.
 */
export function BatteryRack({ runs, evalStatus, selectedId, onSelect }: Props) {
  const now = useNow(runs.some((run) => isLiveRun(run.status)));
  const groups = groupRuns(runs);

  return (
    <div className="rack">
      {groups.map((group) => (
        <section key={group.slot} className="rack-group" style={{ flexGrow: group.runs.length, flexBasis: 0 }} aria-label={group.label}>
          <div className="dim" aria-hidden="true">
            <span className="dim-label">{group.label}</span>
          </div>
          <ol className="rack-strips" style={{ gridTemplateColumns: `repeat(${group.runs.length}, minmax(0, 1fr))` }}>
            {group.runs.map((run) => (
              <Strip key={run.id} run={run} evalStatus={evalStatus} now={now} selected={run.id === selectedId} onSelect={() => onSelect(run.id)} />
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}

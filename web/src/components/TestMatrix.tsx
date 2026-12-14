import type { Run, TestMatrixRow } from "@shared/types";
import { TEST_LOOK } from "../status";
import { groupRuns } from "./BatteryRack";
import { Glyph } from "./Glyph";

interface Props {
  rows: TestMatrixRow[];
  runs: Run[];
  onSelectRun: (runId: string) => void;
}

/** Tests down the side, attempts across the top. Scrolls sideways inside its own box. */
export function TestMatrix({ rows, runs, onSelectRun }: Props) {
  const groups = groupRuns(runs);
  const ordered = groups.flatMap((group) => group.runs);

  return (
    <div className="matrix-wrap">
      <div className="matrix-scroll" tabIndex={0} role="group" aria-label="Test by attempt matrix, scrolls sideways">
        <table className="matrix">
          <thead>
            <tr>
              <th scope="col" className="matrix-test" rowSpan={2}>
                Test
              </th>
              {groups.map((group) => (
                <th key={group.slot} scope="colgroup" colSpan={group.runs.length} className="matrix-group">
                  {group.label}
                </th>
              ))}
              <th scope="col" className="matrix-rate" rowSpan={2}>
                Pass rate
              </th>
            </tr>
            <tr>
              {groups.flatMap((group) =>
                group.runs.map((run, index) => (
                  <th key={run.id} scope="col" className={`matrix-run${index === 0 ? " is-first" : ""}`}>
                    <button type="button" className="matrix-run-btn" onClick={() => onSelectRun(run.id)} aria-label={`Open ${run.label} attempt ${run.attempt}`}>
                      {run.attempt}
                    </button>
                  </th>
                )),
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.name}>
                <th scope="row" className="matrix-test">
                  {row.name}
                </th>
                {groups.flatMap((group) =>
                  group.runs.map((run, index) => {
                    const status = row.results[run.id];
                    const look = status ? TEST_LOOK[status] : null;
                    return (
                      <td key={run.id} className={`matrix-cell${index === 0 ? " is-first" : ""}`}>
                        {look ? (
                          <span className={`cell cell-${status} tone-${look.tone}`} title={`${run.label} attempt ${run.attempt}: ${look.label}`}>
                            <Glyph name={look.glyph} size={13} />
                            <span className="visually-hidden">{look.label}</span>
                          </span>
                        ) : (
                          <span className="cell cell-none" title={`${run.label} attempt ${run.attempt}: did not run`}>
                            <span className="visually-hidden">Did not run</span>
                          </span>
                        )}
                      </td>
                    );
                  }),
                )}
                <td className="matrix-rate">
                  <span className="rate">
                    <span className="rate-bar" aria-hidden="true">
                      <span style={{ width: `${Math.round(row.passRate * 100)}%` }} />
                    </span>
                    {Math.round(row.passRate * 100)}%
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="matrix-key">
        <span className="tone-go"><Glyph name="check" size={13} /> Passed</span>
        <span className="tone-nogo"><Glyph name="cross" size={13} /> Failed</span>
        <span className="tone-idle"><Glyph name="skip" size={13} /> Skipped</span>
        <span className="muted">Blank: the test did not run in that attempt. {ordered.length} attempts, weakest model on the left.</span>
      </p>
    </div>
  );
}

import type { Report, Run } from "@shared/types";
import { TestMatrix } from "./TestMatrix";

function Bullets({ title, items, empty }: { title: string; items: string[]; empty: string }) {
  return (
    <div className="panel">
      <h3 className="panel-title">{title}</h3>
      {items.length === 0 ? (
        <p className="muted">{empty}</p>
      ) : (
        <ul className="plain-list">
          {items.map((item, index) => (
            <li key={index}>{item}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface Props {
  report: Report;
  runs: Run[];
  onSelectRun: (runId: string) => void;
}

/** The rest of the report, closed until someone wants it. */
export function MoreDetail({ report, runs, onSelectRun }: Props) {
  return (
    <details className="disclosure">
      <summary>More detail</summary>
      <div className="disclosure-body">
        {report.summary && report.summary !== report.headline && (
          <div className="panel">
            <h3 className="panel-title">Summary</h3>
            <p className="report-summary">{report.summary}</p>
          </div>
        )}

        <div className="report-pair">
          <Bullets title="What was easy" items={report.easy ?? []} empty="Nothing stood out as easy." />
          <Bullets title="What was hard" items={report.hard ?? []} empty="Nothing stood out as hard." />
        </div>

        {report.testMatrix?.length > 0 && (
          <div className="panel">
            <h3 className="panel-title">Each test, by attempt</h3>
            <TestMatrix rows={report.testMatrix} runs={runs} onSelectRun={onSelectRun} />
          </div>
        )}

        <p className="muted small">
          {!report.writtenBy || report.writtenBy === "rules" ? "This report was written by the built-in rules, without a model." : `This report was written by ${report.writtenBy}.`}
        </p>
      </div>
    </details>
  );
}

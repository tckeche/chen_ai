import type { Finding } from "@shared/types";
import { SEVERITY_LOOK, SEVERITY_ORDER } from "../status";
import { StatusTag } from "./StatusTag";

export function sortFindings(findings: Finding[]): Finding[] {
  return [...findings].sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity));
}

/** Findings, worst first, each with what to change. */
export function FindingList({ findings }: { findings: Finding[] }) {
  return (
    <ol className="findings">
      {sortFindings(findings).map((finding, index) => (
        <li key={`${finding.title}-${index}`} className={`finding tone-edge-${SEVERITY_LOOK[finding.severity].tone}`}>
          <div className="finding-head">
            <StatusTag look={SEVERITY_LOOK[finding.severity]} />
            <h4 className="finding-title">{finding.title}</h4>
          </div>
          <p className="finding-detail">{finding.detail}</p>
          {finding.fix && (
            <p className="finding-fix">
              <span className="label">Fix</span>
              {finding.fix}
            </p>
          )}
        </li>
      ))}
    </ol>
  );
}

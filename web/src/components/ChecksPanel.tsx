import { useState } from "react";
import type { Check } from "@shared/types";
import { fmtDuration } from "../format";
import { CHECK_LOOK } from "../status";
import type { StatusLook } from "../status";
import { Glyph } from "./Glyph";
import { StatusTag } from "./StatusTag";

const NOT_RUN: StatusLook = { label: "Not run", tone: "idle", glyph: "dash" };

function CheckCard({ check, live }: { check: Check; live: boolean }) {
  const [open, setOpen] = useState(false);
  // Once the battery is over, a check that never got a result was simply not run.
  const unfinished = check.status === "pending" || check.status === "running" || (check.status === "skipped" && !check.detail);
  const look = !live && unfinished ? NOT_RUN : CHECK_LOOK[check.status];
  const logId = `check-log-${check.key}`;
  return (
    <li className={`check tone-edge-${look.tone}`}>
      <div className="check-head">
        <h3 className="check-name">{check.label}</h3>
        <StatusTag look={look} />
      </div>
      {check.detail && <p className="check-detail">{check.detail}</p>}
      <div className="check-foot">
        {check.durationMs !== null && <span className="datum">{fmtDuration(check.durationMs)}</span>}
        {check.log && (
          <button type="button" className="btn-link" aria-expanded={open} aria-controls={logId} onClick={() => setOpen(!open)}>
            {open ? "Hide log" : "Show log"}
          </button>
        )}
      </div>
      {check.log && open && (
        <pre id={logId} className="term term-log" tabIndex={0}>
          {check.log}
        </pre>
      )}
    </li>
  );
}

/** One quiet line when everything passed. The full cards when something needs a look. */
export function ChecksPanel({ checks, live }: { checks: Check[]; live: boolean }) {
  const allPassed = checks.length > 0 && checks.every((check) => check.status === "passed");
  const [open, setOpen] = useState(false);
  const cards = (
    <ul id="check-cards" className="checks">
      {checks.map((check) => (
        <CheckCard key={check.key} check={check} live={live} />
      ))}
    </ul>
  );

  if (!allPassed) {
    return (
      <section className="block" aria-labelledby="checks-title">
        <div className="section-head">
          <h2 id="checks-title" className="h2">
            Sanity checks
          </h2>
        </div>
        {checks.length === 0 ? <p className="muted">No sanity checks have run yet.</p> : cards}
      </section>
    );
  }

  return (
    <section className="block" aria-label="Sanity checks">
      <p className="checks-line">
        <span className="tone-go">
          <Glyph name="check" size={14} />
        </span>
        <span>Sanity checks passed: it builds, the solution scores 1, doing nothing scores 0.</span>
        <button type="button" className="btn-link" aria-expanded={open} aria-controls="check-cards" onClick={() => setOpen(!open)}>
          {open ? "Hide" : "Show"}
        </button>
      </p>
      {open && cards}
    </section>
  );
}

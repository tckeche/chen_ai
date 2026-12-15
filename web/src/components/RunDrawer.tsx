import { useEffect, useRef, useState } from "react";
import type { EvalStatus, Evaluation, Run, TestResult } from "@shared/types";
import { elapsedMs, fmtCount, fmtDuration, fmtReward, plural } from "../format";
import { useNow } from "../hooks/useNow";
import { TEST_LOOK, isLiveEval, isLiveRun, isOpenRun, runLook, wasNotRun } from "../status";
import { Glyph } from "./Glyph";
import { StatusTag } from "./StatusTag";
import { Transcript } from "./Transcript";
import { VerdictBlock } from "./VerdictBlock";

function TestRows({ tests }: { tests: TestResult[] }) {
  return (
    <ul className="tests">
      {tests.map((test) => (
        <li key={test.name} className="test">
          <StatusTag look={TEST_LOOK[test.status]} />
          <span className="test-name">{test.name}</span>
          {test.message && <pre className="test-message">{test.message}</pre>}
        </li>
      ))}
    </ul>
  );
}

function WordList({ title, items }: { title: string; items: string[] }) {
  return (
    <div className="debrief-col">
      <h4 className="label">{title}</h4>
      {items.length === 0 ? (
        <p className="muted">Nothing listed.</p>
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
  run: Run;
  evalStatus: EvalStatus;
  onClose: () => void;
  /** Called with the refreshed evaluation after the verdict is changed. */
  onEvaluation: (evaluation: Evaluation) => void;
}

/** Everything about one run: the verdict, the numbers, what the agent said, the tests and the transcript. */
export function RunDrawer({ run, evalStatus, onClose, onEvaluation }: Props) {
  const look = runLook(run, evalStatus);
  const notRun = wasNotRun(run, evalStatus);
  const open = isOpenRun(run.status);
  const debrief = run.debrief;
  const live = isLiveRun(run.status);
  const now = useNow(live);
  const elapsed = elapsedMs(run.startedAt, run.finishedAt, live ? now : null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const passedTests = run.tests.filter((t) => t.status === "passed");
  const otherTests = run.tests.filter((t) => t.status !== "passed");
  // Closed by default. A running attempt opens it, and a click always wins.
  const [transcriptOpen, setTranscriptOpen] = useState<boolean | null>(null);
  const showTranscript = transcriptOpen ?? live;

  useEffect(() => setTranscriptOpen(null), [run.id]);

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      if (event.key === "Tab" && panelRef.current) {
        const focusable = panelRef.current.querySelectorAll<HTMLElement>('button:not(:disabled), [href], input:not(:disabled), summary, [tabindex]:not([tabindex="-1"])');
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    document.body.classList.add("no-scroll");
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.classList.remove("no-scroll");
      previous?.focus();
    };
    // Only on open and close, not on every poll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run.id]);

  return (
    <div className="drawer-layer">
      <div className="drawer-scrim" onClick={onClose} />
      <aside ref={panelRef} className="drawer" role="dialog" aria-modal="true" aria-labelledby="drawer-title">
        <header className="drawer-head">
          <h2 id="drawer-title" className="drawer-title">
            {run.label} run {run.attempt}
          </h2>
          <button ref={closeRef} type="button" className="btn btn-small drawer-close" onClick={onClose}>
            <Glyph name="close" size={13} />
            Close
          </button>
        </header>

        <div className="drawer-body">
          <div className="drawer-status">
            <StatusTag look={look} solid />
            <span className="drawer-model">{run.model}</span>
            {run.tries > 1 && <span className="drawer-tries">Second try. The first one broke and was replaced.</span>}
          </div>
          {live && run.lastActivity && <p className="drawer-activity">{run.lastActivity}</p>}

          {notRun ? (
            <p className="muted">{run.error || "This run was not started."}</p>
          ) : (
            <>
          <VerdictBlock run={run} evalLive={isLiveEval(evalStatus)} onEvaluation={onEvaluation} />

          <dl className="readout">
            <div>
              <dt>Score</dt>
              <dd>{run.reward === null && open ? "None yet" : fmtReward(run.reward)}</dd>
            </div>
            <div>
              <dt>Turns</dt>
              <dd>{run.turns}</dd>
            </div>
            <div>
              <dt>Commands</dt>
              <dd>{run.commands}</dd>
            </div>
            <div>
              <dt>Tokens</dt>
              <dd title={`${run.inputTokens.toLocaleString()} in, ${run.outputTokens.toLocaleString()} out`}>{fmtCount(run.inputTokens + run.outputTokens)}</dd>
            </div>
            <div>
              <dt>Time</dt>
              <dd>{elapsed === null ? (run.startedAt ? "Unknown" : "Not started") : fmtDuration(elapsed)}</dd>
            </div>
          </dl>

          {run.error && (
            <div className={run.status === "error" ? "note note-error" : "note"}>
              <Glyph name={look.glyph} />
              <p>{run.error}</p>
            </div>
          )}

          <section className="drawer-section" aria-labelledby="drawer-debrief">
            <h3 id="drawer-debrief" className="section-title">
              What it did
            </h3>
            {debrief ? (
              <>
                {debrief.summary && <p className="debrief-summary">{debrief.summary}</p>}
                <div className="debrief-grid">
                  <WordList title="Easy" items={debrief.easy ?? []} />
                  <WordList title="Hard" items={debrief.hard ?? []} />
                  <WordList title="Unclear" items={debrief.unclear ?? []} />
                </div>
              </>
            ) : (
              <p className="muted">{open ? "The agent writes this after it stops." : "This run left no notes."}</p>
            )}
          </section>

          <section className="drawer-section" aria-labelledby="drawer-tests">
            <h3 id="drawer-tests" className="section-title">
              Tests
              {run.tests.length > 0 && (
                <span className="section-count">
                  {passedTests.length} of {run.tests.length} passed
                </span>
              )}
            </h3>
            {run.tests.length === 0 ? (
              <p className="muted">{open ? "The tests run after the agent stops." : "This run has no test results."}</p>
            ) : (
              <>
                {otherTests.length > 0 && <TestRows tests={otherTests} />}
                {passedTests.length > 0 && (
                  <details className="disclosure disclosure-small">
                    <summary>{plural(passedTests.length, "test")} passed</summary>
                    <div className="disclosure-body">
                      <TestRows tests={passedTests} />
                    </div>
                  </details>
                )}
              </>
            )}
          </section>

          {run.status !== "queued" && (
            <section className="drawer-section" aria-label="Transcript">
              <button type="button" className="btn" aria-expanded={showTranscript} onClick={() => setTranscriptOpen(!showTranscript)}>
                {showTranscript ? "Hide transcript" : "Show transcript"}
              </button>
              {showTranscript && <Transcript key={run.id} runId={run.id} live={live} />}
            </section>
          )}
            </>
          )}
        </div>
      </aside>
    </div>
  );
}

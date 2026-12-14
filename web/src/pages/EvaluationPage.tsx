import { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import type { Evaluation } from "@shared/types";
import { ApiFailure, api, errorMessage } from "../api";
import { BatteryRack } from "../components/BatteryRack";
import { ChecksPanel } from "../components/ChecksPanel";
import { FindingList } from "../components/FindingList";
import { Glyph } from "../components/Glyph";
import { MoreDetail } from "../components/MoreDetail";
import { RunDrawer } from "../components/RunDrawer";
import { ErrorNote, Loading } from "../components/States";
import { ProgressBanner, VerdictBanner } from "../components/VerdictBanner";
import { fmtDate, fmtDuration, elapsedMs } from "../format";
import { useNow } from "../hooks/useNow";
import { usePolling } from "../hooks/usePolling";
import { isLiveEval } from "../status";

export function EvaluationPage() {
  const { id = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const [evaluation, setEvaluation] = useState<Evaluation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const [cancelError, setCancelError] = useState<string | null>(null);

  useEffect(() => {
    setEvaluation(null);
    setError(null);
    setCancelError(null);
  }, [id]);

  usePolling(
    async () => {
      try {
        const { evaluation: fresh } = await api.getEvaluation(id);
        setEvaluation(fresh);
        setError(null);
        return !isLiveEval(fresh.status);
      } catch (failure) {
        setError(errorMessage(failure));
        // Keep trying through a blip, give up on a missing or forbidden battery.
        return failure instanceof ApiFailure && failure.status >= 400 && failure.status < 500;
      }
    },
    2000,
    `evaluation:${id}:${nonce}`,
  );

  const live = evaluation ? isLiveEval(evaluation.status) : false;
  const now = useNow(live);

  if (error && !evaluation) {
    return (
      <div className="page">
        <p className="crumb">
          <Link to="/">Tasks</Link>
        </p>
        <ErrorNote message={error} onRetry={() => setNonce(nonce + 1)} />
      </div>
    );
  }
  if (!evaluation) {
    return (
      <div className="page">
        <Loading label="Loading battery" />
      </div>
    );
  }

  const selectedId = params.get("attempt");
  const selected = evaluation.runs.find((run) => run.id === selectedId) ?? null;
  const selectRun = (runId: string | null) => {
    const next = new URLSearchParams(params);
    if (runId) next.set("attempt", runId);
    else next.delete("attempt");
    setParams(next, { replace: true, preventScrollReset: true });
  };

  const cancel = async () => {
    setCancelError(null);
    try {
      await api.cancelEvaluation(evaluation.id);
      setNonce(nonce + 1);
    } catch (failure) {
      setCancelError(errorMessage(failure));
    }
  };

  const elapsed = elapsedMs(evaluation.createdAt, evaluation.finishedAt, now);
  const report = evaluation.report;

  return (
    <div className="page page-wide">
      <p className="crumb">
        <Link to="/">Tasks</Link>
        <Glyph name="chevron" size={11} />
        <Link to={`/tasks/${evaluation.taskId}`}>{evaluation.taskName}</Link>
      </p>

      <header className="page-head">
        <h1 className="h1 h1-mono">{evaluation.taskName}</h1>
        <p className="task-meta">
          <span>Started {fmtDate(evaluation.createdAt)}</span>
          {elapsed !== null && <span>{live ? `Running for ${fmtDuration(elapsed)}` : `Took ${fmtDuration(elapsed)}`}</span>}
        </p>
      </header>

      {error && <ErrorNote message={`Could not refresh. ${error}`} onRetry={() => setNonce(nonce + 1)} />}
      {cancelError && <ErrorNote message={cancelError} />}
      {evaluation.error && <ErrorNote message={evaluation.error} />}
      {!live && !report && !evaluation.error && (
        <div className="note">
          <Glyph name="skip" />
          <p>
            {evaluation.status === "cancelled"
              ? "This battery was cancelled. What finished is shown below."
              : "This battery stopped before a report was written."}
          </p>
        </div>
      )}

      {live ? (
        <ProgressBanner evaluation={evaluation} onCancel={cancel} />
      ) : (
        report && <VerdictBanner report={report} passed={evaluation.passed} total={evaluation.total} />
      )}

      {report && (
        <section className="block" aria-labelledby="fix-title">
          <div className="section-head">
            <h2 id="fix-title" className="h2">
              What to fix
            </h2>
          </div>
          {report.findings.length === 0 ? <p className="muted">Nothing to fix was found.</p> : <FindingList findings={report.findings} />}
        </section>
      )}

      <section className="block" aria-labelledby="attempts-title">
        <div className="section-head">
          <h2 id="attempts-title" className="h2">
            The attempts
          </h2>
          {evaluation.runs.length > 0 && <p className="muted small">Select one to see what happened.</p>}
        </div>
        {evaluation.runs.length === 0 ? (
          <p className="muted">No attempts are set up. Ask the admin to check the settings.</p>
        ) : (
          <BatteryRack runs={evaluation.runs} selectedId={selected?.id ?? null} onSelect={selectRun} />
        )}
      </section>

      <ChecksPanel checks={evaluation.checks} />

      {report && <MoreDetail report={report} runs={evaluation.runs} onSelectRun={selectRun} />}

      {selected && <RunDrawer run={selected} onClose={() => selectRun(null)} />}
    </div>
  );
}

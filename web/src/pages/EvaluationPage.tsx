import { useState } from "react";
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
import { isLiveEval, wasNotRun } from "../status";

/** A fresh view for each battery, so nothing from the last one can show under a new address. */
export function EvaluationPage() {
  const { id = "" } = useParams();
  return <EvaluationView key={id} id={id} />;
}

function EvaluationView({ id }: { id: string }) {
  const [params, setParams] = useSearchParams();
  const [evaluation, setEvaluation] = useState<Evaluation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);

  usePolling(
    async (alive) => {
      try {
        const { evaluation: fresh } = await api.getEvaluation(id);
        // An answer that arrives after the page moved on is dropped.
        if (!alive()) return true;
        setEvaluation(fresh);
        setError(null);
        return !isLiveEval(fresh.status);
      } catch (failure) {
        if (!alive()) return true;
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
        <Loading label="Loading the battery" />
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
      setStopping(true);
      setNonce(nonce + 1);
    } catch (failure) {
      setCancelError(errorMessage(failure));
    }
  };

  const elapsed = elapsedMs(evaluation.createdAt, evaluation.finishedAt, live ? now : null);
  const report = evaluation.report;
  const checkFailed = evaluation.checks.some((check) => check.status === "failed");
  const noneRan = evaluation.runs.length > 0 && evaluation.runs.every((run) => wasNotRun(run, evaluation.status));
  // A cancelled battery only has things to fix if it got far enough to find some.
  const showFindings = !live && report && (evaluation.status !== "cancelled" || report.findings.length > 0);

  const checks = <ChecksPanel checks={evaluation.checks} live={live} />;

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
        {evaluation.runner === "mock" && <p className="quiet-line">Demo run. Nothing was really executed.</p>}
      </header>

      {error && <ErrorNote message={`Could not refresh. ${error}`} onRetry={() => setNonce(nonce + 1)} />}
      {cancelError && <ErrorNote message={cancelError} />}

      {live ? <ProgressBanner evaluation={evaluation} stopping={stopping} onCancel={cancel} /> : <VerdictBanner evaluation={evaluation} />}

      {showFindings && (
        <section className="block" aria-labelledby="fix-title">
          <div className="section-head">
            <h2 id="fix-title" className="h2">
              What to fix
            </h2>
          </div>
          {report.findings.length === 0 ? <p className="muted">Nothing to fix was found.</p> : <FindingList findings={report.findings} />}
        </section>
      )}

      {/* A failed sanity check is the whole story, so it comes before the attempts it prevented. */}
      {checkFailed && checks}

      <section className="block" aria-labelledby="attempts-title">
        <div className="section-head">
          <h2 id="attempts-title" className="h2">
            The attempts
          </h2>
          {evaluation.runs.length > 0 && (
            <p className="muted small">{noneRan ? "None were run." : "Select one to see what happened."}</p>
          )}
        </div>
        {evaluation.runs.length === 0 ? (
          <p className="muted">This battery has no attempts.</p>
        ) : (
          <BatteryRack runs={evaluation.runs} evalStatus={evaluation.status} selectedId={selected?.id ?? null} onSelect={selectRun} />
        )}
      </section>

      {!checkFailed && checks}

      {!live && report && !noneRan && <MoreDetail report={report} runs={evaluation.runs} onSelectRun={selectRun} />}

      {selected && <RunDrawer run={selected} evalStatus={evaluation.status} onClose={() => selectRun(null)} />}
    </div>
  );
}

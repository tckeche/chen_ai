import { useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import type { TaskDetail } from "@shared/types";
import { ApiFailure, api, errorMessage } from "../api";
import { useAuth } from "../auth";
import { ConfirmButton } from "../components/ConfirmButton";
import { EvalLine } from "../components/EvalLine";
import { FindingList } from "../components/FindingList";
import { Glyph } from "../components/Glyph";
import { SetupNotice } from "../components/SetupNotice";
import { ErrorNote, Loading } from "../components/States";
import { fmtBytes, fmtDate, fmtMemory, fmtSeconds, plural } from "../format";
import { usePolling } from "../hooks/usePolling";
import { useSetupStatus } from "../hooks/useSetupStatus";
import { isLiveEval } from "../status";

function YesNo({ value, yes = "Yes", no = "No" }: { value: boolean; yes?: string; no?: string }) {
  return (
    <span className={`yesno ${value ? "is-yes" : "is-no"}`}>
      <Glyph name={value ? "check" : "dash"} size={13} />
      {value ? yes : no}
    </span>
  );
}

function TitleBlock({ task }: { task: TaskDetail }) {
  const { meta } = task;
  return (
    <dl className="titleblock" aria-label="Task settings">
      <div>
        <dt>Time for each run</dt>
        <dd>{fmtSeconds(meta.agentTimeoutSec)}</dd>
      </div>
      <div>
        <dt>Time for the tests</dt>
        <dd>{fmtSeconds(meta.verifierTimeoutSec)}</dd>
      </div>
      <div>
        <dt>Time to build</dt>
        <dd>{fmtSeconds(meta.buildTimeoutSec)}</dd>
      </div>
      <div>
        <dt>CPUs</dt>
        <dd>{meta.cpus ?? "Not set"}</dd>
      </div>
      <div>
        <dt>Memory</dt>
        <dd>{fmtMemory(meta.memoryMb)}</dd>
      </div>
      <div>
        <dt>Internet</dt>
        <dd>
          <YesNo value={meta.allowInternet} yes="Allowed" no="Off" />
        </dd>
      </div>
      <div>
        <dt>Solution</dt>
        <dd>
          <YesNo value={meta.hasSolution} yes="Included" no="Missing" />
        </dd>
      </div>
      <div>
        <dt>Tests run in their own container</dt>
        <dd>
          <YesNo value={meta.separateVerifier} />
        </dd>
      </div>
      <div className="titleblock-wide">
        <dt>Working folder</dt>
        <dd className="mono">{meta.workdir}</dd>
      </div>
      {(meta.category || meta.difficulty) && (
        <div className="titleblock-wide">
          <dt>Category and difficulty</dt>
          <dd>{[meta.category, meta.difficulty].filter(Boolean).join(", ")}</dd>
        </div>
      )}
    </dl>
  );
}

/** A fresh view for each task, so nothing from the last one can show under a new address. */
export function TaskPage() {
  const { id = "" } = useParams();
  return <TaskView key={id} id={id} />;
}

function TaskView({ id }: { id: string }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [status] = useSetupStatus();
  // Set when an upload went through but the ladder could not start.
  const location = useLocation();
  const startError = (location.state as { startError?: string } | null)?.startError ?? null;
  const [task, setTask] = useState<TaskDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const [starting, setStarting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(startError);

  usePolling(
    async (alive) => {
      try {
        const { task: loaded } = await api.getTask(id);
        if (!alive()) return true;
        setTask(loaded);
        setError(null);
        return !loaded.evaluations.some((ev) => isLiveEval(ev.status));
      } catch (failure) {
        if (!alive()) return true;
        setError(errorMessage(failure));
        return failure instanceof ApiFailure && failure.status >= 400 && failure.status < 500;
      }
    },
    4000,
    `task:${id}:${nonce}`,
  );

  if (error && !task) {
    return (
      <div className="page">
        <p className="crumb">
          <Link to="/">Tasks</Link>
        </p>
        <ErrorNote message={error} onRetry={() => setNonce(nonce + 1)} />
      </div>
    );
  }
  if (!task) {
    return (
      <div className="page">
        <Loading label="Loading task" />
      </div>
    );
  }

  const liveEval = task.evaluations.find((ev) => isLiveEval(ev.status));
  const blocked = status !== null && !status.ready;
  // The panel already lists what is missing, so the same sentence is not repeated under it.
  const shownActionError = blocked && actionError?.startsWith("Chen-AI is not set up") ? null : actionError;

  const start = async () => {
    setStarting(true);
    setActionError(null);
    try {
      const { evaluation } = await api.startEvaluation(task.id);
      navigate(`/evaluations/${evaluation.id}`);
    } catch (failure) {
      setActionError(errorMessage(failure));
      setStarting(false);
    }
  };

  const remove = async () => {
    setActionError(null);
    try {
      await api.deleteTask(task.id);
      navigate("/", { replace: true });
    } catch (failure) {
      setActionError(errorMessage(failure));
    }
  };

  return (
    <div className="page">
      <p className="crumb">
        <Link to="/">Tasks</Link>
      </p>

      <header className="page-head page-head-split">
        <div>
          <h1 className="h1 h1-mono">{task.name}</h1>
          <p className="task-meta">
            <span>Uploaded {fmtDate(task.createdAt)}</span>
          </p>
        </div>
        <div className="run-box">
          {liveEval ? (
            <Link className="btn btn-primary btn-big" to={`/evaluations/${liveEval.id}`}>
              Open the live runs
            </Link>
          ) : (
            <button type="button" className="btn btn-primary btn-big" disabled={starting || blocked} onClick={() => void start()}>
              {starting ? "Starting" : "Run the ladder"}
            </button>
          )}
        </div>
      </header>

      {!liveEval && <SetupNotice status={status} isAdmin={user?.role === "admin"} />}
      {status?.ready && status.lineup && (
        <p className="hint">
          Each task runs Realm's ladder: {status.lineup}. Later stages only run if the one before stays within its limit.
        </p>
      )}
      {shownActionError && <ErrorNote message={shownActionError} />}
      {error && <ErrorNote message={`Could not refresh. ${error}`} onRetry={() => setNonce(nonce + 1)} />}

      {task.warnings.length > 0 && (
        <section className="block" aria-labelledby="warnings-title">
          <div className="section-head">
            <h2 id="warnings-title" className="h2">
              Problems found in the files
            </h2>
          </div>
          <FindingList findings={task.warnings} />
        </section>
      )}

      <section className="block" aria-labelledby="evals-title">
        <div className="section-head">
          <h2 id="evals-title" className="h2">
            Past runs
          </h2>
        </div>
        {task.evaluations.length === 0 ? (
          <p className="muted">This task has not been run yet.</p>
        ) : (
          <ul className="task-list">
            {task.evaluations.map((ev) => (
              <li key={ev.id}>
                <Link className="task-row" to={`/evaluations/${ev.id}`}>
                  <span className="task-row-main">
                    <span className="task-name task-name-plain">{fmtDate(ev.createdAt)}</span>
                  </span>
                  <span className="task-row-state">
                    <EvalLine evaluation={ev} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <details className="disclosure">
        <summary>Task details</summary>
        <div className="disclosure-body">
          <TitleBlock task={task} />

          <h3 className="panel-title">Instruction, {plural(task.instructionWords ?? 0, "word")}</h3>
          <pre className="sheet-text" tabIndex={0}>
            {task.instruction || "The instruction is empty."}
          </pre>

          <h3 className="panel-title">
            {plural(task.files.length, "file")}, {fmtBytes(task.sizeBytes)}
          </h3>
          {task.files.length > 0 && (
            <ul className="files">
              {task.files.map((file) => (
                <li key={file.path}>
                  <span className="file-path">{file.path}</span>
                  <span className="file-size">{fmtBytes(file.size)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </details>

      <section className="block danger-zone" aria-label="Delete task">
        <p className="muted">Deleting removes the task and all its results.</p>
        <ConfirmButton label="Delete task" prompt={`Delete ${task.name} and its results?`} confirmLabel="Delete task" onConfirm={remove} />
      </section>
    </div>
  );
}

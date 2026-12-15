import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import type { TaskDetail, TaskSummary } from "@shared/types";
import { ApiFailure, api, errorMessage } from "../api";
import { useAuth } from "../auth";
import { EvalLine } from "../components/EvalLine";
import { SetupNotice } from "../components/SetupNotice";
import { Empty, ErrorNote, Loading } from "../components/States";
import { UploadZone } from "../components/UploadZone";
import { fmtDate } from "../format";
import { usePolling } from "../hooks/usePolling";
import { useSetupStatus } from "../hooks/useSetupStatus";
import { isLiveEval } from "../status";

export function TasksPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const [status] = useSetupStatus();
  const [tasks, setTasks] = useState<TaskSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  // Keeps polling only while something is live somewhere in the list.
  usePolling(
    async (alive) => {
      try {
        const { tasks: list } = await api.listTasks();
        if (!alive()) return true;
        setTasks(list);
        setError(null);
        return !list.some((task) => task.latest && isLiveEval(task.latest.status));
      } catch (failure) {
        if (!alive()) return true;
        setError(errorMessage(failure));
        // Keep trying through a blip. Stop when the server says no.
        return failure instanceof ApiFailure && failure.status >= 400 && failure.status < 500;
      }
    },
    4000,
    `tasks:${nonce}`,
  );

  // Unknown counts as ready: the server refuses with a plain sentence if it is not.
  const canRun = status?.ready ?? true;

  // One step: a good upload starts the ladder straight away, when it can run.
  const afterUpload = async (task: TaskDetail) => {
    if (!canRun) {
      navigate(`/tasks/${task.id}`);
      return;
    }
    try {
      const { evaluation } = await api.startEvaluation(task.id);
      navigate(`/evaluations/${evaluation.id}`);
    } catch (failure) {
      navigate(`/tasks/${task.id}`, { state: { startError: errorMessage(failure) } });
    }
  };

  return (
    <div className="page">
      <header className="page-head">
        <h1 className="h1">Tasks</h1>
      </header>

      <SetupNotice status={status} isAdmin={isAdmin} />

      <UploadZone onUploaded={afterUpload} startsBattery={canRun} />
      {status && status.lineup && (
        <p className="hint upload-lineup">
          Each task runs Realm's ladder: {status.lineup}. Later stages only run if the one before stays within its limit.
        </p>
      )}

      <section aria-label="Tasks" className="block">
        {error && <ErrorNote message={tasks ? `Could not refresh. ${error}` : error} onRetry={() => setNonce(nonce + 1)} />}
        {!tasks && !error && <Loading label="Loading tasks" />}
        {tasks && tasks.length === 0 && <Empty title="No tasks yet">Drop a task .zip above to test it.</Empty>}
        {tasks && tasks.length > 0 && (
          <ul className="task-list">
            {tasks.map((task) => (
              <li key={task.id}>
                <Link className="task-row" to={task.latest ? `/evaluations/${task.latest.id}` : `/tasks/${task.id}`}>
                  <span className="task-row-main">
                    <span className="task-name">{task.name}</span>
                    <span className="task-meta">
                      <span>{fmtDate(task.createdAt)}</span>
                      {isAdmin && task.uploadedBy && <span>{task.uploadedBy}</span>}
                    </span>
                  </span>
                  <span className="task-row-state">
                    <EvalLine evaluation={task.latest} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

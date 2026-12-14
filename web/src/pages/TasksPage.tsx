import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import type { TaskDetail, TaskSummary } from "@shared/types";
import { api, errorMessage } from "../api";
import { useAuth } from "../auth";
import { EvalLine } from "../components/EvalLine";
import { Empty, ErrorNote, Loading } from "../components/States";
import { UploadZone } from "../components/UploadZone";
import { fmtDate } from "../format";
import { usePolling } from "../hooks/usePolling";
import { isLiveEval } from "../status";

export function TasksPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const [tasks, setTasks] = useState<TaskSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  // Keeps polling only while a battery is live somewhere in the list.
  usePolling(
    async () => {
      try {
        const { tasks: list } = await api.listTasks();
        setTasks(list);
        setError(null);
        return !list.some((task) => task.latest && isLiveEval(task.latest.status));
      } catch (failure) {
        setError(errorMessage(failure));
        return true;
      }
    },
    4000,
    `tasks:${nonce}`,
  );

  // One step: a good upload starts the battery straight away.
  const startBattery = async (task: TaskDetail) => {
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

      <UploadZone onUploaded={startBattery} />

      <section aria-label="Tasks" className="block">
        {error && <ErrorNote message={error} onRetry={() => setNonce(nonce + 1)} />}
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
                      {isAdmin && <span>{task.uploadedBy}</span>}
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

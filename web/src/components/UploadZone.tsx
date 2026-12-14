import { useRef, useState } from "react";
import type { TaskDetail } from "@shared/types";
import { api, errorMessage } from "../api";
import type { UploadHandle } from "../api";
import { fmtBytes } from "../format";
import { Glyph } from "./Glyph";

const MAX_BYTES = 200 * 1024 * 1024;

interface Props {
  /** Called after a good upload. The zone stays busy until this settles. */
  onUploaded: (task: TaskDetail) => Promise<void> | void;
}

type Phase =
  | { kind: "idle" }
  | { kind: "uploading"; name: string; fraction: number }
  | { kind: "checking"; name: string }
  | { kind: "starting"; name: string }
  | { kind: "error"; message: string };

export function UploadZone({ onUploaded }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const handleRef = useRef<UploadHandle | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [over, setOver] = useState(false);
  const busy = phase.kind !== "idle" && phase.kind !== "error";

  const start = (file: File | undefined) => {
    if (!file || busy) return;
    if (!file.name.toLowerCase().endsWith(".zip")) {
      setPhase({ kind: "error", message: `${file.name} is not a .zip file. Zip the task folder and drop that.` });
      return;
    }
    if (file.size > MAX_BYTES) {
      setPhase({ kind: "error", message: `${file.name} is ${fmtBytes(file.size)}. The limit is 200 MB.` });
      return;
    }
    setPhase({ kind: "uploading", name: file.name, fraction: 0 });
    const handle = api.uploadTask(file, (fraction) => {
      setPhase(fraction >= 1 ? { kind: "checking", name: file.name } : { kind: "uploading", name: file.name, fraction });
    });
    handleRef.current = handle;
    handle.promise
      .then(async ({ task }) => {
        setPhase({ kind: "starting", name: file.name });
        await onUploaded(task);
        setPhase({ kind: "idle" });
      })
      .catch((error: unknown) => setPhase({ kind: "error", message: errorMessage(error) }))
      .finally(() => {
        handleRef.current = null;
        if (inputRef.current) inputRef.current.value = "";
      });
  };

  const percent = phase.kind === "uploading" ? Math.round(phase.fraction * 100) : busy ? 100 : 0;

  return (
    <div className="upload">
      <div
        className={`dropzone${over ? " is-over" : ""}${busy ? " is-busy" : ""}`}
        onDragOver={(event) => {
          event.preventDefault();
          if (!busy) setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setOver(false);
          start(event.dataTransfer.files[0]);
        }}
      >
        <input
          ref={inputRef}
          id="task-zip"
          className="visually-hidden"
          type="file"
          accept=".zip,application/zip,application/x-zip-compressed"
          disabled={busy}
          onChange={(event) => start(event.target.files?.[0])}
        />
        {busy ? (
          <div className="upload-progress" role="status" aria-live="polite">
            <p className="upload-file">{phase.name}</p>
            <div
              className="meter"
              role="progressbar"
              aria-label="Upload progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
            >
              <span className="meter-fill" style={{ width: `${percent}%` }} />
            </div>
            <div className="upload-row">
              <span>
                {phase.kind === "starting" ? "Starting the battery" : phase.kind === "checking" ? "Uploaded. Checking the task" : `Uploading, ${percent}%`}
              </span>
              {phase.kind === "uploading" && (
                <button type="button" className="btn btn-small" onClick={() => handleRef.current?.abort()}>
                  Cancel upload
                </button>
              )}
            </div>
          </div>
        ) : (
          <label htmlFor="task-zip" className="dropzone-label">
            <span className="dropzone-icon">
              <Glyph name="upload" size={22} />
            </span>
            <span className="dropzone-text">
              <strong>Drop a task .zip here</strong>, or <span className="linkish">choose a file</span>
            </span>
            <span className="dropzone-hint">The battery starts as soon as the upload finishes.</span>
          </label>
        )}
      </div>
      {phase.kind === "error" && (
        <div className="note note-error" role="alert">
          <Glyph name="bang" />
          <p>{phase.message}</p>
        </div>
      )}
    </div>
  );
}

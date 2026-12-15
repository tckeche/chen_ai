import { useEffect, useRef, useState } from "react";
import type { TaskDetail } from "@shared/types";
import { UploadAborted, api, errorMessage } from "../api";
import type { UploadHandle } from "../api";
import { fmtBytes } from "../format";
import { Glyph } from "./Glyph";

const MAX_BYTES = 200 * 1024 * 1024;

interface Props {
  /** Called after a good upload. The zone stays busy until this settles. */
  onUploaded: (task: TaskDetail) => Promise<void> | void;
  /** False when the setup is not finished: the zip is saved, but no battery starts. */
  startsBattery: boolean;
}

type Phase =
  | { kind: "idle" }
  | { kind: "uploading"; name: string; fraction: number }
  | { kind: "checking"; name: string }
  | { kind: "starting"; name: string }
  | { kind: "error"; message: string };

export function UploadZone({ onUploaded, startsBattery }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const handleRef = useRef<UploadHandle | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [over, setOver] = useState(false);
  const busy = phase.kind !== "idle" && phase.kind !== "error";
  // A ref as well as state, so two drops in quick succession cannot both start.
  const busyRef = useRef(false);
  const mounted = useRef(true);

  // Leaving the page stops the upload, so it cannot start a battery behind the person's back.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      handleRef.current?.abort();
    };
  }, []);

  const reject = (message: string) => {
    setPhase({ kind: "error", message });
    // Clear the picker so choosing the same file again is noticed.
    if (inputRef.current) inputRef.current.value = "";
  };

  const start = (files: FileList | null | undefined) => {
    if (busyRef.current || !files || files.length === 0) return;
    if (files.length > 1) return reject("Drop one .zip at a time.");
    const file = files[0];
    if (!file.name.toLowerCase().endsWith(".zip")) return reject(`${file.name} is not a .zip file. Zip the task folder and drop that.`);
    if (file.size === 0) return reject(`${file.name} is empty.`);
    if (file.size > MAX_BYTES) return reject(`${file.name} is ${fmtBytes(file.size)}. The limit is 200 MB.`);

    busyRef.current = true;
    setPhase({ kind: "uploading", name: file.name, fraction: 0 });
    const handle = api.uploadTask(file, (fraction) => {
      setPhase(fraction >= 1 ? { kind: "checking", name: file.name } : { kind: "uploading", name: file.name, fraction });
    });
    handleRef.current = handle;
    handle.promise
      .then(async ({ task }) => {
        handleRef.current = null;
        if (!mounted.current) return;
        setPhase({ kind: "starting", name: file.name });
        await onUploaded(task);
        if (mounted.current) setPhase({ kind: "idle" });
      })
      .catch((error: unknown) => {
        if (!mounted.current) return;
        setPhase(error instanceof UploadAborted ? { kind: "idle" } : { kind: "error", message: errorMessage(error) });
      })
      .finally(() => {
        handleRef.current = null;
        busyRef.current = false;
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
        onDragLeave={(event) => {
          // Moving onto a child also fires this. Only leaving the zone itself counts.
          if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setOver(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setOver(false);
          start(event.dataTransfer.files);
        }}
      >
        <input
          ref={inputRef}
          id="task-zip"
          className="visually-hidden"
          type="file"
          accept=".zip,application/zip,application/x-zip-compressed"
          disabled={busy}
          onChange={(event) => start(event.target.files)}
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
                {phase.kind === "starting"
                  ? startsBattery
                    ? "Starting the battery"
                    : "Saved. Opening the task"
                  : phase.kind === "checking"
                    ? "Uploaded. Checking the task"
                    : `Uploading, ${percent}%`}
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
            <span className="dropzone-hint">
              {startsBattery ? "The battery starts as soon as the upload finishes." : "The task is saved. You can run its battery once the setup is finished."}
            </span>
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

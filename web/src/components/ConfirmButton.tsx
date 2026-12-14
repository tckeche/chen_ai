import { useEffect, useRef, useState } from "react";

interface Props {
  label: string;
  /** The question shown once the button is pressed. */
  prompt: string;
  confirmLabel: string;
  cancelLabel?: string;
  onConfirm: () => Promise<void> | void;
  className?: string;
  disabled?: boolean;
}

/** A destructive action that asks in place instead of opening a browser dialog. */
export function ConfirmButton({ label, prompt, confirmLabel, cancelLabel = "Keep", onConfirm, className = "btn btn-small btn-danger-quiet", disabled }: Props) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (asking) cancelRef.current?.focus();
  }, [asking]);

  if (!asking) {
    return (
      <button type="button" className={className} disabled={disabled} onClick={() => setAsking(true)}>
        {label}
      </button>
    );
  }

  return (
    <span className="confirm" role="group" aria-label={prompt}>
      <span className="confirm-prompt">{prompt}</span>
      <button
        type="button"
        className="btn btn-small btn-danger"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await onConfirm();
          } finally {
            setBusy(false);
            setAsking(false);
          }
        }}
      >
        {busy ? "Working" : confirmLabel}
      </button>
      <button ref={cancelRef} type="button" className="btn btn-small" disabled={busy} onClick={() => setAsking(false)}>
        {cancelLabel}
      </button>
    </span>
  );
}

import { useEffect, useRef, useState } from "react";

interface Props {
  username: string;
  password: string;
  /** "created" for a new account, "reset" for a new password on an old one. */
  reason: "created" | "reset";
  onDone: () => void;
}

/** Shows a generated password exactly once. */
export function SecretPanel({ username, password, reason, onDone }: Props) {
  const [copied, setCopied] = useState<"no" | "yes" | "failed">("no");
  const fieldRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setCopied("no");
    panelRef.current?.focus();
  }, [password]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(password);
      setCopied("yes");
    } catch {
      fieldRef.current?.select();
      setCopied("failed");
    }
  };

  return (
    <div className="secret" role="region" aria-label="One time password" tabIndex={-1} ref={panelRef}>
      <p className="secret-title">
        {reason === "created" ? "Account created for " : "New password for "}
        <strong>{username}</strong>
      </p>
      <div className="secret-row">
        <input
          ref={fieldRef}
          className="secret-value"
          readOnly
          value={password}
          aria-label={`Password for ${username}`}
          onFocus={(event) => event.target.select()}
          spellCheck={false}
        />
        <button type="button" className="btn btn-primary" onClick={() => void copy()}>
          {copied === "yes" ? "Copied" : "Copy password"}
        </button>
      </div>
      <p className="secret-warning" aria-live="polite">
        {copied === "failed"
          ? "Copy did not work. The password is selected, so copy it by hand. You will not see this again."
          : "Copy it now and send it to them. You will not see this again."}
      </p>
      <button type="button" className="btn btn-small" onClick={onDone}>
        I have saved it
      </button>
    </div>
  );
}

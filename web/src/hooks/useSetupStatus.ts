import { useCallback, useEffect, useState } from "react";
import type { SetupStatus } from "@shared/types";
import { api } from "../api";

/**
 * Whether a battery can run right now. Null until the answer is in, and null if it could not be
 * fetched: the page then behaves as before and the server has the last word.
 */
export function useSetupStatus(): [SetupStatus | null, () => void] {
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let alive = true;
    api
      .getStatus()
      .then(({ status: fresh }) => {
        if (alive) setStatus(fresh);
      })
      .catch(() => {
        if (alive) setStatus(null);
      });
    return () => {
      alive = false;
    };
  }, [nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  return [status, reload];
}

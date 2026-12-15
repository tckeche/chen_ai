import { useEffect, useRef } from "react";

/**
 * Calls `tick` now and then every `intervalMs` after each call settles.
 * Stops when `tick` resolves to true (done), on unmount, and when `key` is null.
 * Waits while the tab is hidden and picks up again when it is shown.
 * Changing `key` restarts the loop.
 *
 * `tick` is handed `alive`. It turns false once the key has changed or the page is gone,
 * so a slow answer for an old key can be dropped instead of overwriting the new page.
 */
export function usePolling(tick: (alive: () => boolean) => Promise<boolean>, intervalMs: number, key: string | null): void {
  const tickRef = useRef(tick);
  tickRef.current = tick;

  useEffect(() => {
    if (key === null) return;
    let stopped = false;
    let timer: number | undefined;
    let waitingForVisible = false;

    const run = async () => {
      if (stopped) return;
      if (document.hidden) {
        waitingForVisible = true;
        return;
      }
      let done = false;
      try {
        done = await tickRef.current(() => !stopped);
      } catch {
        done = false;
      }
      if (stopped || done) return;
      timer = window.setTimeout(run, intervalMs);
    };

    const onVisibility = () => {
      if (!document.hidden && waitingForVisible) {
        waitingForVisible = false;
        void run();
      }
    };

    document.addEventListener("visibilitychange", onVisibility);
    void run();

    return () => {
      stopped = true;
      if (timer !== undefined) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [key, intervalMs]);
}

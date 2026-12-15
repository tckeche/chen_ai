import { useLayoutEffect, useRef, useState } from "react";
import type { TranscriptEvent } from "@shared/types";
import { TRANSCRIPT_PAGE, api, errorMessage } from "../api";
import { usePolling } from "../hooks/usePolling";
import { Loading } from "./States";

const COLLAPSE_LINES = 14;
const PREVIEW_LINES = 8;

function LongText({ text, className }: { text: string; className: string }) {
  const [open, setOpen] = useState(false);
  const lines = text.replace(/\n+$/, "").split("\n");
  const long = lines.length > COLLAPSE_LINES || text.length > 2400;
  const shown = !long || open ? lines.join("\n") : lines.slice(0, PREVIEW_LINES).join("\n").slice(0, 1200);
  return (
    <>
      <pre className={className}>{shown || " "}</pre>
      {long && (
        <button type="button" className="tr-more" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Collapse output" : `Show all ${lines.length} lines`}
        </button>
      )}
    </>
  );
}

function EventView({ event }: { event: TranscriptEvent }) {
  switch (event.kind) {
    case "command":
      return (
        <div className="tr tr-command">
          <span className="tr-prompt" aria-hidden="true">
            $
          </span>
          <span className="visually-hidden">Command: </span>
          <pre className="tr-cmd">{event.text}</pre>
        </div>
      );
    case "output": {
      const code = event.exitCode;
      return (
        <div className="tr tr-output">
          <LongText text={event.text} className="tr-out" />
          {code !== undefined && code !== null && code !== 0 && <span className="tr-exit">Exit code {code}</span>}
        </div>
      );
    }
    case "assistant":
      return (
        <div className="tr tr-assistant">
          <span className="tr-who">Agent</span>
          <p>{event.text}</p>
        </div>
      );
    case "verifier":
      return (
        <div className="tr tr-verifier">
          <span className="tr-who">Tests</span>
          <LongText text={event.text} className="tr-out" />
        </div>
      );
    case "debrief":
      return (
        <div className="tr tr-assistant tr-debrief">
          <span className="tr-who">Agent's notes</span>
          <p>{event.text}</p>
        </div>
      );
    case "error":
      return (
        <div className="tr tr-error" role="note">
          <span className="tr-who">Error</span>
          <LongText text={event.text} className="tr-out" />
        </div>
      );
    case "system":
      return <p className="tr tr-system">{event.text}</p>;
  }
}

interface Props {
  runId: string;
  /** True while the attempt is running or being tested. */
  live: boolean;
}

export function Transcript({ runId, live }: Props) {
  const [events, setEvents] = useState<TranscriptEvent[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastSeq = useRef(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const atBottom = useRef(live);
  const liveRef = useRef(live);
  liveRef.current = live;

  // Restarting on a change of `live` gives one last fetch after the attempt ends.
  usePolling(
    async (alive) => {
      try {
        // The server sends one page at a time. Keep asking until a page comes back short,
        // so a long attempt is shown whole and not cut at the first page.
        for (;;) {
          const { events: page } = await api.getTranscript(runId, lastSeq.current);
          if (!alive()) return true;
          const added = page.filter((event) => event.seq > lastSeq.current);
          if (added.length > 0) {
            lastSeq.current = added[added.length - 1].seq;
            setEvents((current) => [...current, ...added]);
          }
          if (page.length < TRANSCRIPT_PAGE || added.length === 0) break;
        }
        setError(null);
      } catch (failure) {
        if (!alive()) return true;
        setError(errorMessage(failure));
      }
      setLoaded(true);
      return !liveRef.current;
    },
    2000,
    `${runId}:${live ? "live" : "still"}`,
  );

  useLayoutEffect(() => {
    const box = boxRef.current;
    if (box && atBottom.current) box.scrollTop = box.scrollHeight;
  }, [events]);

  return (
    <div className="transcript">
      <div
        ref={boxRef}
        className="term term-transcript"
        tabIndex={0}
        role="log"
        aria-label="Transcript"
        aria-live="off"
        onScroll={(event) => {
          const box = event.currentTarget;
          atBottom.current = box.scrollHeight - box.scrollTop - box.clientHeight < 32;
        }}
      >
        {!loaded && <Loading label="Loading transcript" />}
        {loaded && events.length === 0 && !error && (
          <p className="tr tr-system">{live ? "Nothing yet. The agent is starting." : "This attempt has no transcript."}</p>
        )}
        {events.map((event) => (
          <EventView key={event.seq} event={event} />
        ))}
        {live && loaded && (
          <p className="tr tr-system tr-live" role="status">
            Live. New lines appear as the agent works.
          </p>
        )}
      </div>
      {error && <p className="field-error">The transcript could not be loaded. {error}</p>}
    </div>
  );
}

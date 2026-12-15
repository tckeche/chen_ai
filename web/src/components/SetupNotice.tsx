import { Link } from "react-router-dom";
import type { SetupStatus } from "@shared/types";
import { Glyph } from "./Glyph";

interface Props {
  status: SetupStatus | null;
  isAdmin: boolean;
  /** Off on the Settings page itself. */
  linkToSettings?: boolean;
}

/** Says, before anything is uploaded, whether a battery can run and what is missing. */
export function SetupNotice({ status, isAdmin, linkToSettings = true }: Props) {
  if (!status) return null;
  if (!status.ready) {
    return (
      <section className="setup" aria-labelledby="setup-title">
        <h2 id="setup-title" className="setup-title">
          <Glyph name="bang" size={18} />
          Chen-AI cannot run a battery yet
        </h2>
        {status.problems.length > 0 && (
          <ul className="setup-list">
            {status.problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        )}
        {isAdmin ? (
          linkToSettings && (
            <p>
              <Link to="/admin/settings">Open Settings</Link>
            </p>
          )
        ) : (
          <p>Ask the administrator to finish the setup.</p>
        )}
      </section>
    );
  }
  if (status.demo) return <p className="quiet-line">Demo mode is on. Attempts are simulated and nothing is really run.</p>;
  return null;
}

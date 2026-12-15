import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { Spend } from "@shared/types";
import { api, errorMessage } from "../api";
import { ErrorNote, Loading } from "../components/States";
import { fmtCount, fmtDate, fmtUsd, plural } from "../format";

/** What the runs have cost, per run, with totals. */
export function SpendingPage() {
  const [spend, setSpend] = useState<Spend | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let alive = true;
    setError(null);
    api
      .getSpend()
      .then(({ spend: fresh }) => alive && setSpend(fresh))
      .catch((failure) => alive && setError(errorMessage(failure)));
    return () => {
      alive = false;
    };
  }, [nonce]);

  if (error && !spend) {
    return (
      <div className="page">
        <ErrorNote message={error} onRetry={() => setNonce(nonce + 1)} />
      </div>
    );
  }
  if (!spend) {
    return (
      <div className="page">
        <Loading label="Adding up the costs" />
      </div>
    );
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1 className="h1">Spending</h1>
          <p className="muted">What each run cost. These are estimates from token counts and list prices. Your OpenAI, Anthropic and E2B bills are the real figures.</p>
        </div>
      </header>

      <dl className="spend-totals">
        <div>
          <dt>Today</dt>
          <dd>{fmtUsd(spend.todayUsd)}</dd>
        </div>
        <div>
          <dt>Last 30 days</dt>
          <dd>{fmtUsd(spend.last30DaysUsd)}</dd>
        </div>
        <div>
          <dt>All time</dt>
          <dd>{fmtUsd(spend.totalUsd)}</dd>
        </div>
      </dl>

      {spend.unpriced.length > 0 && (
        <p className="spend-warn tone-warn" role="status">
          No price is known for {spend.unpriced.join(", ")}, so those tokens are not in the totals.
        </p>
      )}

      {spend.evaluations.length === 0 ? (
        <p className="muted">Nothing has been run yet.</p>
      ) : (
        <ul className="spend-list">
          {spend.evaluations.map((ev) => (
            <li key={ev.id} className="spend-item">
              <details>
                <summary className="spend-summary">
                  <span className="spend-name">{ev.taskName}</span>
                  <span className="spend-meta">
                    {fmtDate(ev.createdAt)} · {plural(ev.runs.length, "run")}
                    {ev.runner === "mock" ? " · demo" : ""}
                  </span>
                  <span className="spend-total">{fmtUsd(ev.totalUsd)}</span>
                </summary>
                <div className="table-scroll">
                  <table className="spend-table">
                    <thead>
                      <tr>
                        <th scope="col">Run</th>
                        <th scope="col">Model</th>
                        <th scope="col" className="num">Tokens in</th>
                        <th scope="col" className="num">Tokens out</th>
                        <th scope="col" className="num">Model</th>
                        <th scope="col" className="num">Review</th>
                        <th scope="col" className="num">Sandbox</th>
                        <th scope="col" className="num">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ev.runs.map((run) => (
                        <tr key={run.id}>
                          <th scope="row">
                            <Link to={`/evaluations/${ev.id}?attempt=${run.id}`}>
                              {run.label} run {run.attempt}
                            </Link>
                          </th>
                          <td className="mono">{run.model}</td>
                          <td className="num">{fmtCount(run.inputTokens)}</td>
                          <td className="num">{fmtCount(run.outputTokens)}</td>
                          <td className="num">{fmtUsd(run.modelUsd)}</td>
                          <td className="num">{fmtUsd(run.reviewUsd)}</td>
                          <td className="num">{fmtUsd(run.sandboxUsd)}</td>
                          <td className="num strong">{fmtUsd(run.totalUsd)}</td>
                        </tr>
                      ))}
                      <tr>
                        <th scope="row" colSpan={7}>
                          Sanity checks and report
                        </th>
                        <td className="num strong">{fmtUsd(ev.otherUsd)}</td>
                      </tr>
                    </tbody>
                    <tfoot>
                      <tr>
                        <th scope="row" colSpan={7}>
                          Total for this task run
                        </th>
                        <td className="num strong">{fmtUsd(ev.totalUsd)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </details>
            </li>
          ))}
        </ul>
      )}

      <details className="spend-prices">
        <summary>Prices used</summary>
        <div className="table-scroll">
          <table className="spend-table">
            <thead>
              <tr>
                <th scope="col">Model</th>
                <th scope="col" className="num">Input, per million tokens</th>
                <th scope="col" className="num">Cached input</th>
                <th scope="col" className="num">Output</th>
              </tr>
            </thead>
            <tbody>
              {spend.prices.map((price) => (
                <tr key={price.model}>
                  <th scope="row" className="mono">{price.model}</th>
                  <td className="num">${price.input.toFixed(2)}</td>
                  <td className="num">${price.cached.toFixed(2)}</td>
                  <td className="num">${price.output.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted">Sandbox time is priced at E2B's rate for the size the task asks for. Runs on the demo runner cost nothing.</p>
      </details>
    </div>
  );
}

import { useCallback, useEffect, useState } from "react";
import type { Effort, LineupSlot, Provider, RunnerKind, Settings } from "@shared/types";
import { api, errorMessage } from "../api";
import type { TestResult, TestTarget } from "../api";
import { Glyph } from "../components/Glyph";
import { SetupNotice } from "../components/SetupNotice";
import { ErrorNote, Loading } from "../components/States";
import { useSetupStatus } from "../hooks/useSetupStatus";

type KeyName = "anthropic" | "openai" | "e2b";

const KEY_ROWS: { name: KeyName; label: string; envName: string }[] = [
  { name: "anthropic", label: "Anthropic", envName: "ANTHROPIC_API_KEY" },
  { name: "openai", label: "OpenAI", envName: "OPENAI_API_KEY" },
  { name: "e2b", label: "E2B", envName: "E2B_API_KEY" },
];

const RUNNERS: { kind: RunnerKind; label: string; note: string }[] = [
  { kind: "docker", label: "Docker", note: "On the machine this app runs on." },
  { kind: "e2b", label: "E2B", note: "In the cloud. Use this on Replit." },
  { kind: "mock", label: "Demo", note: "Simulated runs. Nothing is really executed." },
];

const PROVIDERS: { value: Provider; label: string }[] = [
  { value: "anthropic", label: "Anthropic" },
  { value: "openai", label: "OpenAI" },
  { value: "mock", label: "Demo" },
];
const EFFORTS: { value: Effort; label: string }[] = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
];

interface Draft {
  runner: RunnerKind;
  lineup: LineupSlot[];
  analyst: Settings["analyst"];
  limits: Settings["limits"];
}

function draftOf(settings: Settings): Draft {
  return {
    runner: settings.runner,
    lineup: settings.lineup.map((slot) => ({ ...slot })),
    analyst: { ...settings.analyst },
    limits: { ...settings.limits },
  };
}

function clampInt(raw: string, min: number, max: number): number {
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

function TestLine({ result }: { result: TestResult }) {
  return (
    <div className={`test-line ${result.ok ? "tone-go" : "tone-nogo"}`} role="status">
      <p className="test-line-head">
        <Glyph name={result.ok ? "check" : "cross"} size={13} />
        <strong>{result.ok ? "Works." : "Failed."}</strong> <span>{result.detail}</span>
      </p>
    </div>
  );
}

export function SettingsPage() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tests, setTests] = useState<Partial<Record<TestTarget, TestResult>>>({});
  const [testing, setTesting] = useState<TestTarget | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [status, reloadStatus] = useSetupStatus();

  const load = useCallback(async () => {
    try {
      const { settings: loaded } = await api.getSettings();
      setSettings(loaded);
      setDraft(draftOf(loaded));
      setLoadError(null);
    } catch (failure) {
      setLoadError(errorMessage(failure));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loadError && !settings) {
    return (
      <div className="page">
        <h1 className="h1">Settings</h1>
        <ErrorNote message={loadError} onRetry={() => void load()} />
      </div>
    );
  }
  if (!settings || !draft) {
    return (
      <div className="page">
        <Loading label="Loading settings" />
      </div>
    );
  }

  const dirty = JSON.stringify(draft) !== JSON.stringify(draftOf(settings));
  const lineupProblem = draft.lineup.some((slot) => !slot.model.trim())
    ? "Every model on the ladder needs a model name."
    : !draft.analyst.model.trim()
      ? "The report writer needs a model name."
      : null;

  const edit = (change: Partial<Draft>) => {
    setDraft({ ...draft, ...change });
    setSavedAt(null);
  };
  const editSlot = (index: number, change: Partial<LineupSlot>) =>
    edit({ lineup: draft.lineup.map((slot, i) => (i === index ? { ...slot, ...change } : slot)) });

  const runTest = async (target: TestTarget) => {
    setTesting(target);
    try {
      const result = await api.testSettings(target);
      setTests((current) => ({ ...current, [target]: result }));
    } catch (failure) {
      setTests((current) => ({ ...current, [target]: { ok: false, detail: errorMessage(failure) } }));
    } finally {
      setTesting(null);
    }
  };

  const save = async () => {
    if (saving || lineupProblem) return;
    setSaving(true);
    setSaveError(null);
    // The ladder's shape is fixed. Only the model name and effort are sent.
    const lineup = draft.lineup.map((slot) => ({ slot: slot.slot, model: slot.model.trim(), effort: slot.effort }));
    try {
      const { settings: updated } = await api.updateSettings({
        runner: draft.runner,
        lineup,
        analyst: { ...draft.analyst, model: draft.analyst.model.trim() },
        limits: draft.limits,
      });
      setSettings(updated);
      setDraft(draftOf(updated));
      setSavedAt(Date.now());
      reloadStatus();
    } catch (failure) {
      setSaveError(errorMessage(failure));
    } finally {
      setSaving(false);
    }
  };

  const modelListId = (provider: Provider) => `models-${provider}`;

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1 className="h1">Settings</h1>
          <p className="lede">API keys are read from Replit Secrets. They are never saved in the app.</p>
        </div>
      </header>

      {(["anthropic", "openai"] as const).map((provider) => (
        <datalist key={provider} id={modelListId(provider)}>
          {(tests[provider]?.models ?? []).map((model) => (
            <option key={model} value={model} />
          ))}
        </datalist>
      ))}

      <SetupNotice status={status} isAdmin linkToSettings={false} />

      <section className="block" aria-labelledby="keys-title">
        <div className="section-head">
          <h2 id="keys-title" className="h2">
            API keys
          </h2>
        </div>
        <ul className="keys">
          {KEY_ROWS.map((row) => {
            const isSet = settings.keys[row.name].set;
            const result = tests[row.name];
            // The E2B key only matters when runs happen on E2B.
            const optional = row.name === "e2b" && settings.runner !== "e2b";
            return (
              <li key={row.name} className="key-row">
                <h3 className="key-name">{row.label}</h3>
                {isSet ? (
                  <p className="key-state tone-go">
                    <Glyph name="check" size={13} />
                    <span>Set</span>
                  </p>
                ) : (
                  <p className={`key-state ${optional ? "tone-idle" : "tone-warn"}`}>
                    <Glyph name={optional ? "dash" : "bang"} size={13} />
                    <span>
                      {optional ? "Not set. Only needed when runs happen on E2B. To add it, put " : "Missing. Add "}
                      <code>{row.envName}</code> in Replit Secrets, then restart the app.
                    </span>
                  </p>
                )}
                <div className="key-controls">
                  <button type="button" className="btn" disabled={!isSet || testing !== null} onClick={() => void runTest(row.name)}>
                    {testing === row.name ? "Testing" : "Test"}
                  </button>
                </div>
                {result && <TestLine result={result} />}
              </li>
            );
          })}
        </ul>
      </section>

      <details className="disclosure">
        <summary>Advanced</summary>
        <div className="disclosure-body">
      <section className="block" aria-labelledby="runner-title">
        <div className="section-head">
          <h2 id="runner-title" className="h2">
            Runner
          </h2>
          <p className="muted small">Where each run happens.</p>
        </div>
        <fieldset className="runners">
          <legend className="visually-hidden">Runner</legend>
          {RUNNERS.map((runner) => (
            <label key={runner.kind} className={`runner${draft.runner === runner.kind ? " is-on" : ""}`}>
              <input type="radio" name="runner" value={runner.kind} checked={draft.runner === runner.kind} onChange={() => edit({ runner: runner.kind })} />
              <span className="runner-text">
                <span className="runner-name">{runner.label}</span>
                <span className="runner-note">{runner.note}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <div className="runner-test">
          <button type="button" className="btn btn-small" disabled={testing !== null} onClick={() => void runTest("docker")}>
            {testing === "docker" ? "Testing" : "Test Docker"}
          </button>
          {tests.docker && <TestLine result={tests.docker} />}
        </div>
      </section>

      <section className="block" aria-labelledby="lineup-title">
        <div className="section-head">
          <h2 id="lineup-title" className="h2">
            Ladder
          </h2>
        </div>
        <p className="hint lineup-help">Realm fixes which models run and how many times. Change a model name only if Test says the key cannot see it.</p>
        <ul className="lineup">
          {draft.lineup.map((slot, index) => (
            <li key={slot.slot} className="lineup-row">
              <div className="lineup-who">
                <span className="lineup-name">{slot.label}</span>
                <span className="lineup-fixed">
                  Stage {slot.stage}, {slot.count} runs
                </span>
              </div>
              <div className="field lineup-model">
                <label htmlFor={`slot-model-${index}`}>Model name</label>
                <input
                  id={`slot-model-${index}`}
                  className="input-mono"
                  spellCheck={false}
                  list={slot.provider === "mock" ? undefined : modelListId(slot.provider)}
                  value={slot.model}
                  onChange={(event) => editSlot(index, { model: event.target.value })}
                />
              </div>
              <div className="field lineup-effort">
                <label htmlFor={`slot-effort-${index}`}>Effort</label>
                <select id={`slot-effort-${index}`} value={slot.effort} onChange={(event) => editSlot(index, { effort: event.target.value as Effort })}>
                  {EFFORTS.map((effort) => (
                    <option key={effort.value} value={effort.value}>
                      {effort.label}
                    </option>
                  ))}
                </select>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="block" aria-labelledby="analyst-title">
        <div className="section-head">
          <h2 id="analyst-title" className="h2">
            Report writer
          </h2>
          <p className="muted small">The model that writes the report.</p>
        </div>
        <div className="form-row">
          <div className="field">
            <label htmlFor="analyst-provider">Provider</label>
            <select
              id="analyst-provider"
              value={draft.analyst.provider}
              onChange={(event) => edit({ analyst: { ...draft.analyst, provider: event.target.value as Provider } })}
            >
              {PROVIDERS.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field field-grow">
            <label htmlFor="analyst-model">Model name</label>
            <input
              id="analyst-model"
              className="input-mono"
              spellCheck={false}
              list={draft.analyst.provider === "mock" ? undefined : modelListId(draft.analyst.provider)}
              value={draft.analyst.model}
              onChange={(event) => edit({ analyst: { ...draft.analyst, model: event.target.value } })}
            />
          </div>
        </div>
      </section>

      <section className="block" aria-labelledby="limits-title">
        <div className="section-head">
          <h2 id="limits-title" className="h2">
            Limits
          </h2>
        </div>
        <div className="form-row form-row-3">
          <div className="field">
            <label htmlFor="limit-turns">Turns per run, at most</label>
            <input
              id="limit-turns"
              type="number"
              inputMode="numeric"
              min={1}
              max={1000}
              value={draft.limits.maxTurns}
              onChange={(event) => edit({ limits: { ...draft.limits, maxTurns: clampInt(event.target.value, 1, 1000) } })}
            />
          </div>
          <div className="field">
            <label htmlFor="limit-concurrency">Runs going at once</label>
            <input
              id="limit-concurrency"
              type="number"
              inputMode="numeric"
              min={1}
              max={32}
              value={draft.limits.concurrency}
              onChange={(event) => edit({ limits: { ...draft.limits, concurrency: clampInt(event.target.value, 1, 32) } })}
            />
          </div>
          <div className="field">
            <label htmlFor="limit-minutes">Minutes per run, at most</label>
            <input
              id="limit-minutes"
              type="number"
              inputMode="numeric"
              min={1}
              max={720}
              value={draft.limits.maxAgentMinutes}
              onChange={(event) => edit({ limits: { ...draft.limits, maxAgentMinutes: clampInt(event.target.value, 1, 720) } })}
            />
            <p className="hint">Runs stop here even if the task allows longer.</p>
          </div>
        </div>
      </section>

      <div className={`savebar${dirty ? " is-dirty" : ""}`} role="region" aria-label="Save settings">
        <p className="savebar-state" aria-live="polite">
          {saveError ? (
            <span className="tone-nogo">
              <Glyph name="bang" size={13} /> {saveError}
            </span>
          ) : lineupProblem ? (
            <span className="tone-warn">
              <Glyph name="bang" size={13} /> {lineupProblem}
            </span>
          ) : dirty ? (
            "You have changes that are not saved."
          ) : savedAt ? (
            <span className="tone-go">
              <Glyph name="check" size={13} /> Saved
            </span>
          ) : (
            "Everything here is saved."
          )}
        </p>
        <button type="button" className="btn" disabled={!dirty || saving} onClick={() => edit(draftOf(settings))}>
          Discard changes
        </button>
        <button type="button" className="btn btn-primary" disabled={!dirty || saving || lineupProblem !== null} onClick={() => void save()}>
          {saving ? "Saving" : "Save settings"}
        </button>
      </div>
        </div>
      </details>
    </div>
  );
}

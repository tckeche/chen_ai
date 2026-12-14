import { useCallback, useEffect, useState } from "react";
import type { Effort, LineupSlot, Provider, RunnerKind, Settings } from "@shared/types";
import { api, errorMessage } from "../api";
import type { TestResult, TestTarget } from "../api";
import { ConfirmButton } from "../components/ConfirmButton";
import { Glyph } from "../components/Glyph";
import { ErrorNote, Loading } from "../components/States";
import { plural } from "../format";

type KeyName = "e2b";

const KEY_ROWS: { name: KeyName; label: string }[] = [
  { name: "e2b", label: "E2B" },
];
const PROVIDER_KEY_ROWS = [
  { name: "anthropic", label: "Anthropic", envName: "ANTHROPIC_API_KEY" },
  { name: "openai", label: "OpenAI", envName: "OPENAI_API_KEY" },
] as const;

const RUNNERS: { kind: RunnerKind; label: string; note: string }[] = [
  { kind: "docker", label: "Docker", note: "On this machine." },
  { kind: "e2b", label: "E2B", note: "In the cloud. Use this on Replit." },
  { kind: "mock", label: "Mock", note: "A demo with fake agents. Nothing really runs." },
];

const PROVIDERS: { value: Provider; label: string }[] = [
  { value: "anthropic", label: "Anthropic" },
  { value: "openai", label: "OpenAI" },
  { value: "mock", label: "Mock" },
];
const EFFORTS: Effort[] = ["low", "medium", "high"];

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

function slugFor(label: string, taken: string[]): string {
  const base = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "slot";
  let slug = base;
  let n = 2;
  while (taken.includes(slug)) slug = `${base}-${n++}`;
  return slug;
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
  const [keyInput, setKeyInput] = useState<Record<KeyName, string>>({ e2b: "" });
  const [keyBusy, setKeyBusy] = useState<KeyName | null>(null);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [tests, setTests] = useState<Partial<Record<TestTarget, TestResult>>>({});
  const [testing, setTesting] = useState<TestTarget | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);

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
  const totalAttempts = draft.lineup.reduce((sum, slot) => sum + slot.count, 0);
  const lineupProblem = draft.lineup.some((slot) => !slot.label.trim() || !slot.model.trim())
    ? "Every lineup row needs a name and a model id."
    : !draft.analyst.model.trim()
      ? "The report writer needs a model id."
      : null;

  const edit = (change: Partial<Draft>) => {
    setDraft({ ...draft, ...change });
    setSavedAt(null);
  };
  const editSlot = (index: number, change: Partial<LineupSlot>) =>
    edit({ lineup: draft.lineup.map((slot, i) => (i === index ? { ...slot, ...change } : slot)) });

  const putKey = async (name: KeyName, value: string | null) => {
    setKeyBusy(name);
    setKeyError(null);
    try {
      const { settings: updated } = await api.updateSettings({ keys: { [name]: value } });
      setSettings({ ...settings, keys: updated.keys });
      setKeyInput((current) => ({ ...current, [name]: "" }));
      setTests((current) => ({ ...current, [name]: undefined }));
    } catch (failure) {
      setKeyError(errorMessage(failure));
    } finally {
      setKeyBusy(null);
    }
  };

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
    // Rows added here get their stable key from the label. Existing rows keep theirs.
    const known = settings.lineup.map((slot) => slot.slot);
    const taken = [...known];
    const lineup = draft.lineup.map((slot) => {
      const label = slot.label.trim();
      const key = known.includes(slot.slot) ? slot.slot : slugFor(label, taken);
      if (!taken.includes(key)) taken.push(key);
      return { ...slot, slot: key, label, model: slot.model.trim() };
    });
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
    } catch (failure) {
      setSaveError(errorMessage(failure));
    } finally {
      setSaving(false);
    }
  };

  const addSlot = () =>
    edit({
      lineup: [
        ...draft.lineup,
        { slot: slugFor("new", draft.lineup.map((s) => s.slot)), label: "", provider: "anthropic", model: "", count: 1, effort: "medium" },
      ],
    });

  const modelListId = (provider: Provider) => `models-${provider}`;

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1 className="h1">Settings</h1>
          <p className="lede">Provider keys come from Replit Secrets. The E2B key stays encrypted in app settings.</p>
        </div>
      </header>

      {(["anthropic", "openai"] as const).map((provider) => (
        <datalist key={provider} id={modelListId(provider)}>
          {(tests[provider]?.models ?? []).map((model) => (
            <option key={model} value={model} />
          ))}
        </datalist>
      ))}

      <section className="block" aria-label="Provider API keys">
        <div className="section-head">
          <h2 className="h2">Provider API keys</h2>
          <p className="hint">Add these names in Replit Secrets. The app does not save these keys in its database.</p>
        </div>
        <ul className="keys">
          {PROVIDER_KEY_ROWS.map((row) => {
            const status = settings.keys[row.name];
            const result = tests[row.name];
            return (
              <li key={row.name} className="key-row">
                <div className="key-head">
                  <h3 className="key-name">{row.label}</h3>
                  <span className={`yesno ${status.set ? "is-yes" : "is-no"}`}>
                    <Glyph name={status.set ? "check" : "dash"} size={13} />
                    {status.set ? "Set in Replit Secrets" : "Not set in Replit Secrets"}
                  </span>
                </div>
                <p className="hint"><code>{row.envName}</code></p>
                <div className="key-controls">
                  <button type="button" className="btn" disabled={!status.set || testing === row.name} onClick={() => void runTest(row.name)}>
                    {testing === row.name ? "Testing" : "Test"}
                  </button>
                </div>
                {result && <TestLine result={result} />}
              </li>
            );
          })}
        </ul>
      </section>

      <section className="block" aria-label="E2B API key">
        <div className="section-head">
          <h2 className="h2">E2B API key</h2>
        </div>
        {keyError && <ErrorNote message={keyError} />}
        <ul className="keys">
          {KEY_ROWS.map((row) => {
            const status = settings.keys[row.name];
            const busy = keyBusy === row.name;
            const result = tests[row.name];
            return (
              <li key={row.name} className="key-row">
                <div className="key-head">
                  <h3 className="key-name">{row.label}</h3>
                  <span className={`yesno ${status.set ? "is-yes" : "is-no"}`}>
                    <Glyph name={status.set ? "check" : "dash"} size={13} />
                    {status.set ? (status.hint ? `Saved, ends in ${status.hint}` : "Saved") : "Not set yet"}
                  </span>
                </div>
                <div className="key-controls">
                  <label className="visually-hidden" htmlFor={`key-${row.name}`}>
                    New {row.label} key
                  </label>
                  <input
                    id={`key-${row.name}`}
                    className="input-mono"
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={status.set ? "Paste a new key to replace it" : "Paste the key"}
                    value={keyInput[row.name]}
                    onChange={(event) => setKeyInput({ ...keyInput, [row.name]: event.target.value })}
                  />
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy || !keyInput[row.name].trim()}
                    onClick={() => void putKey(row.name, keyInput[row.name].trim())}
                  >
                    {busy ? "Saving" : "Save"}
                  </button>
                  <button type="button" className="btn" disabled={!status.set || testing === row.name} onClick={() => void runTest(row.name)}>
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
          <p className="muted small">Where each attempt runs.</p>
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
          <button type="button" className="btn btn-small" disabled={testing === "docker"} onClick={() => void runTest("docker")}>
            {testing === "docker" ? "Testing" : "Test Docker on this machine"}
          </button>
          {tests.docker && <TestLine result={tests.docker} />}
        </div>
      </section>

      <section className="block" aria-labelledby="lineup-title">
        <div className="section-head">
          <h2 id="lineup-title" className="h2">
            Lineup
          </h2>
          <p className="muted small">
            <strong className="total">{plural(totalAttempts, "attempt")}</strong> in each battery. List the weakest model first.
          </p>
        </div>
        {draft.lineup.length === 0 ? (
          <p className="muted">The lineup is empty, so a battery would only run the sanity checks.</p>
        ) : (
          <ul className="lineup">
            {draft.lineup.map((slot, index) => (
              <li key={slot.slot} className="lineup-row">
                <div className="field lineup-label">
                  <label htmlFor={`slot-label-${index}`}>Name</label>
                  <input id={`slot-label-${index}`} value={slot.label} placeholder="Haiku" onChange={(event) => editSlot(index, { label: event.target.value })} />
                </div>
                <div className="field lineup-provider">
                  <label htmlFor={`slot-provider-${index}`}>Provider</label>
                  <select id={`slot-provider-${index}`} value={slot.provider} onChange={(event) => editSlot(index, { provider: event.target.value as Provider })}>
                    {PROVIDERS.map((p) => (
                      <option key={p.value} value={p.value}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field lineup-model">
                  <label htmlFor={`slot-model-${index}`}>Model id</label>
                  <input
                    id={`slot-model-${index}`}
                    className="input-mono"
                    spellCheck={false}
                    list={slot.provider === "mock" ? undefined : modelListId(slot.provider)}
                    value={slot.model}
                    onChange={(event) => editSlot(index, { model: event.target.value })}
                  />
                </div>
                <div className="field lineup-count">
                  <label htmlFor={`slot-count-${index}`}>Attempts</label>
                  <input
                    id={`slot-count-${index}`}
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={5}
                    value={slot.count}
                    onChange={(event) => editSlot(index, { count: clampInt(event.target.value, 0, 5) })}
                  />
                </div>
                <div className="field lineup-effort">
                  <label htmlFor={`slot-effort-${index}`}>Effort</label>
                  <select id={`slot-effort-${index}`} value={slot.effort} onChange={(event) => editSlot(index, { effort: event.target.value as Effort })}>
                    {EFFORTS.map((effort) => (
                      <option key={effort} value={effort}>
                        {effort}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  className="btn btn-small btn-danger-quiet lineup-remove"
                  onClick={() => edit({ lineup: draft.lineup.filter((_, i) => i !== index) })}
                  aria-label={`Remove ${slot.label || "this row"} from the lineup`}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
        <button type="button" className="btn btn-small" onClick={addSlot}>
          Add a model
        </button>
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
            <label htmlFor="analyst-model">Model id</label>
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
            <label htmlFor="limit-turns">Turns per attempt, at most</label>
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
            <label htmlFor="limit-concurrency">Attempts running at once</label>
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
            <label htmlFor="limit-minutes">Minutes per attempt, at most</label>
            <input
              id="limit-minutes"
              type="number"
              inputMode="numeric"
              min={1}
              max={720}
              value={draft.limits.maxAgentMinutes}
              onChange={(event) => edit({ limits: { ...draft.limits, maxAgentMinutes: clampInt(event.target.value, 1, 720) } })}
            />
            <p className="hint">Attempts stop here even if the task allows longer.</p>
          </div>
        </div>
      </section>

      {KEY_ROWS.some((row) => settings.keys[row.name].set) && (
        <section className="block" aria-labelledby="remove-title">
          <div className="section-head">
            <h2 id="remove-title" className="h2">
              Remove a saved key
            </h2>
          </div>
          <div className="remove-keys">
            {KEY_ROWS.filter((row) => settings.keys[row.name].set).map((row) => (
              <ConfirmButton
                key={row.name}
                label={`Remove ${row.label} key`}
                prompt={`Remove the ${row.label} key?`}
                confirmLabel="Remove"
                disabled={keyBusy === row.name}
                onConfirm={() => putKey(row.name, null)}
              />
            ))}
          </div>
        </section>
      )}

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

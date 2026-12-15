import type { ModelSession, SendInput, SessionOptions, Turn } from "./types.js";

// Scripted stand-ins for real models. They cost nothing and need no key. Their commands are
// written for the bundled sample task (samples/sales-report), so against any other task they
// simply fail. Model ids: mock-good, mock-sloppy, mock-lazy.

interface Script {
  steps: { say: string; command: string }[];
  final: string;
  debrief: object;
  /** What the demo runner should pretend the tests said. */
  simulated: { reward: number; failed: string[] };
}

const report = (filter: string) => `mkdir -p /app/output && python3 - <<'PY'
import csv, json, collections
rows = [r for r in csv.DictReader(open('/app/data/orders.csv'))${filter}]
revenue = collections.defaultdict(float)
for r in rows:
    revenue[r['product']] += int(r['quantity']) * float(r['unit_price'])
json.dump({
    'completed_orders': len(rows),
    'total_revenue': round(sum(revenue.values()), 2),
    'top_product': max(revenue, key=revenue.get),
}, open('/app/output/report.json', 'w'), indent=2)
print(open('/app/output/report.json').read())
PY`;

const SCRIPTS: Record<string, Script> = {
  "mock-good": {
    steps: [
      { say: "I will look at the data first.", command: "ls -la /app /app/data && head -5 /app/data/orders.csv" },
      { say: "The status column has more than one value. Checking which.", command: "cut -d, -f5 /app/data/orders.csv | sort | uniq -c" },
      { say: "Only completed orders count. Writing the report.", command: report(" if r['status'] == 'completed'") },
    ],
    final: "report.json is written from completed orders only.",
    debrief: {
      summary: "Read the CSV, kept completed orders, summed quantity times unit price per product and wrote the three keys.",
      easy: ["The file layout and the three report keys were stated exactly."],
      hard: ["Spotting that refunded and cancelled rows must be left out before summing."],
      unclear: ["The instruction does not say whether top_product is by revenue or by units. I assumed revenue."],
      confidence: 0.9,
    },
    simulated: { reward: 1, failed: [] },
  },
  "mock-sloppy": {
    steps: [
      { say: "Looking at the input.", command: "head -3 /app/data/orders.csv" },
      { say: "Summing every row.", command: report("") },
    ],
    final: "Done. The report is in /app/output/report.json.",
    debrief: {
      summary: "Summed every row in the CSV and wrote the report.",
      easy: ["Parsing the CSV and writing JSON."],
      hard: ["Nothing stood out."],
      unclear: ["It was not obvious to me which statuses count as a sale."],
      confidence: 0.7,
    },
    simulated: { reward: 0, failed: ["test_completed_orders", "test_total_revenue", "test_top_product"] },
  },
  "mock-lazy": {
    steps: [{ say: "Checking the folder.", command: "ls /app" }],
    final: "I could not work out what the report should contain, so I stopped.",
    debrief: {
      summary: "Listed the folder and stopped without writing a report.",
      easy: [],
      hard: ["Deciding where to start."],
      unclear: [],
      confidence: 0.05,
    },
    simulated: { reward: 0, failed: ["test_report_exists", "test_completed_orders", "test_total_revenue", "test_top_product"] },
  },
};

const pick = (model: string) => SCRIPTS[model] ?? SCRIPTS["mock-lazy"];
export const mockOutcome = (model: string) => pick(model).simulated;
export const MOCK_MODELS = Object.keys(SCRIPTS);

export function mockSession(opts: SessionOptions): ModelSession {
  const script = pick(opts.model);
  const usage = { input: 0, output: 0, cached: 0 };
  let step = 0;
  return {
    usage,
    async send(input: SendInput): Promise<Turn> {
      await new Promise((r) => setTimeout(r, 400)); // so the live view has something to show
      usage.input += 900 + step * 350;
      usage.output += 120;
      if (input.text?.includes("JSON")) return { text: JSON.stringify(script.debrief), calls: [], stop: "done" };
      const next = script.steps[step++];
      if (!next) return { text: script.final, calls: [], stop: "done" };
      return { text: next.say, calls: [{ id: `call_${step}`, command: next.command, restart: false }], stop: "tools" };
    },
  };
}

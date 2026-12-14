#!/bin/bash
set -euo pipefail
mkdir -p /app/output
python3 - <<'PY'
import csv, json, collections
revenue = collections.defaultdict(float)
count = 0
for row in csv.DictReader(open("/app/data/orders.csv")):
    if row["status"] != "completed":
        continue
    count += 1
    revenue[row["product"]] += int(row["quantity"]) * float(row["unit_price"])
json.dump(
    {"completed_orders": count, "total_revenue": round(sum(revenue.values()), 2), "top_product": max(revenue, key=revenue.get)},
    open("/app/output/report.json", "w"),
    indent=2,
)
PY

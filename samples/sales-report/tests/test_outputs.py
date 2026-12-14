"""Checks /app/output/report.json. No third-party packages, so it runs without network."""
import json
import os

REPORT = "/app/output/report.json"


def load():
    with open(REPORT) as f:
        return json.load(f)


def test_report_exists():
    assert os.path.isfile(REPORT), "report.json was not written to /app/output"
    assert isinstance(load(), dict), "report.json is not a JSON object"


def test_completed_orders():
    assert load()["completed_orders"] == 8, "completed_orders should count only completed orders (8)"


def test_total_revenue():
    value = load()["total_revenue"]
    assert isinstance(value, (int, float)), "total_revenue must be a JSON number"
    assert abs(value - 919.65) <= 0.01, f"total_revenue should be 919.65, got {value}"


def test_top_product():
    assert load()["top_product"] == "Shaft collar", "top_product should be the product with the most completed revenue"


if __name__ == "__main__":
    tests = [test_report_exists, test_completed_orders, test_total_revenue, test_top_product]
    results = []
    for test in tests:
        try:
            test()
            results.append({"name": test.__name__, "status": "passed"})
            print(f"PASSED {test.__name__}")
        except Exception as exc:  # a missing file or key is a failed test, not a crash
            results.append({"name": test.__name__, "status": "failed", "message": str(exc) or type(exc).__name__})
            print(f"FAILED {test.__name__} - {exc}")
    passed = sum(r["status"] == "passed" for r in results)
    with open("/logs/verifier/ctrf.json", "w") as f:
        json.dump({"results": {"tool": {"name": "chen-sample"}, "summary": {"tests": len(results), "passed": passed}, "tests": results}}, f)
    with open("/logs/verifier/reward.txt", "w") as f:
        f.write("1" if passed == len(results) else "0")
    print(f"{passed} of {len(results)} passed")

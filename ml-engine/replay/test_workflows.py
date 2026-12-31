from datetime import date
from pathlib import Path
import sqlite3
import tempfile
import unittest

from fastapi import HTTPException
from replay.api import CsvRequest, run_csv
from replay.schedule import tick


CSV = """week_start,sku,demand_units
2025-01-06,SKU1,2
2025-01-13,SKU1,2
2025-01-20,SKU1,2
2025-01-27,SKU1,2
2025-02-03,SKU1,4
2025-02-10,SKU1,1
"""
SCENARIO = {
    "schema_version": 1,
    "columns": {"week": "week_start", "sku": "sku", "quantity": "demand_units"},
    "quantity_kind": "demand", "confirm_no_inbound": True, "current_stock": 2,
}


class CsvWorkflowTests(unittest.TestCase):
    def test_csv_replay_and_draft(self):
        result = run_csv(CsvRequest(csv=CSV, **SCENARIO))
        self.assertEqual(result["delta"]["cost"], -5)
        self.assertEqual(result["draft"]["previous_forecast"], 2.5)
        self.assertEqual(result["draft"]["previous_actual"], 1)
        self.assertEqual(result["draft"]["ordered"], 3)

    def test_sales_proxy_and_no_baseline(self):
        request = {**SCENARIO, "quantity_kind": "sales", "baseline_target": None}
        result = run_csv(CsvRequest(csv=CSV, **request))
        self.assertIsNone(result["baseline"])
        self.assertIsNone(result["forecast"]["summary"]["cost"])
        self.assertTrue(any("Exploratory" in warning for warning in result["warnings"]))

    def test_csv_validation_and_historical_inbound(self):
        with self.assertRaises(HTTPException) as failure:
            run_csv(CsvRequest(csv=CSV.replace("2025-02-10", "2025-02-17"), **SCENARIO))
        self.assertEqual(failure.exception.status_code, 422)
        request = {**SCENARIO, "confirm_no_inbound": False,
                   "initial_inbound": [{"arrival": "2025-02-03", "units": 1}]}
        result = run_csv(CsvRequest(csv=CSV, **request))
        self.assertEqual(result["baseline"]["ledger"][0]["received"], 1)

    def test_schedule_pause_staleness_and_deduplication(self):
        with tempfile.TemporaryDirectory() as directory, sqlite3.connect(":memory:") as db:
            path = Path(directory)
            (path / "input.csv").write_text(CSV)
            db.execute("CREATE TABLE refreshes (week TEXT PRIMARY KEY, attempts INT, status TEXT, report TEXT)")
            config = {"enabled": False, "source_file": "input.csv", "scenario": SCENARIO}
            self.assertEqual(tick(config, path, db, date(2025, 2, 17))["status"], "paused")
            config["enabled"] = True
            self.assertEqual(tick(config, path, db, date(2025, 2, 17))["status"], "needs_attention")
            config["stock_as_of"] = "2025-02-17"
            self.assertEqual(tick(config, path, db, date(2025, 2, 17))["status"], "completed")
            self.assertEqual(tick(config, path, db, date(2025, 2, 18))["status"], "already_reported")
            for _ in range(3):
                self.assertEqual(tick(config, path, db, date(2025, 2, 24))["status"], "needs_attention")
            self.assertEqual(tick(config, path, db, date(2025, 2, 24))["status"], "retry_limit")

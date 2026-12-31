from datetime import date, datetime, timedelta, timezone
from fractions import Fraction
import unittest

from fastapi import HTTPException
from fastapi.encoders import jsonable_encoder

from executors import EXECUTORS
from pipeline_runner import run_pipeline
from replay.api import CsvRequest, run_csv
from replay.datasets import DatasetError, parse_external_forecasts
from replay.test_workflows import CSV, SCENARIO


HEADER = "sku,issued_on,week_start,forecast_units\n"


class InventoryRegressions(unittest.TestCase):
    def test_latest_eligible_forecast_and_exact_decimal(self):
        forecasts = parse_external_forecasts(
            HEADER + "SKU1,2025-01-31,2025-02-03,1.23\n"
                     "SKU1,2025-02-02,2025-02-03,2.01\n"
                     "SKU1,2025-02-03,2025-02-03,999\n"
                     "SKU1,2025-02-04,2025-02-03,999", "SKU1")
        self.assertEqual(forecasts[date(2025, 2, 3)]["units"], Fraction(201, 100))
        self.assertEqual(forecasts[date(2025, 2, 3)]["issued"], date(2025, 2, 2))

    def test_invalid_dates_and_unbounded_numbers(self):
        for row in (
            "SKU1,2025-02-30,2025-02-03,1",
            "SKU1,2025-02-01,2025-02-04,1",
            "SKU1,2025-02-01,2025-02-03,NaN",
            "SKU1,2025-02-01,2025-02-03,1e-100000000",
        ):
            with self.subTest(row=row), self.assertRaises(DatasetError):
                parse_external_forecasts(HEADER + row, "SKU1")

    def test_missing_external_evaluation_week_rejected(self):
        with self.assertRaises(HTTPException) as failure:
            run_csv(CsvRequest(csv=CSV, forecast_csv=HEADER + "SKU1,2025-02-01,2025-02-03,4", **SCENARIO))
        self.assertIn("2025-02-10", failure.exception.detail[0]["msg"])

    def test_actuals_in_the_open_utc_week_rejected(self):
        today = datetime.now(timezone.utc).date()
        monday = today - timedelta(days=today.weekday())
        rows = "\n".join(f"{monday - timedelta(weeks=offset)},SKU1,1" for offset in range(4, -1, -1))
        with self.assertRaises(HTTPException) as failure:
            run_csv(CsvRequest(csv="week_start,sku,demand_units\n" + rows, **SCENARIO))
        self.assertIn("completed UTC weeks", failure.exception.detail[0]["msg"])

    def test_inbound_arrival_is_additive(self):
        request = {**SCENARIO, "confirm_no_inbound": False,
                   "initial_inbound": [{"arrival": "2025-02-10", "units": 1}], "baseline_target": 6}
        result = run_csv(CsvRequest(csv=CSV, **request))
        self.assertEqual(result["baseline"]["ledger"][0]["ordered"], 2)
        self.assertEqual(result["baseline"]["ledger"][1]["received"], 3)

    def test_pipeline_inventory_node_matches_standalone(self):
        graph = run_pipeline([
            {"id": "csv", "data": {"nodeType": "csv_upload", "config": {"csv_content": CSV}}},
            {"id": "replay", "data": {"nodeType": "inventory_replay", "config": {
                "holding_cost": 1, "shortage_cost": 5
            }}},
        ], [{"source": "csv", "target": "replay", "sourceHandle": "dataframe", "targetHandle": "dataframe"}],
            EXECUTORS)
        self.assertTrue(graph["success"], graph.get("error"))
        expected = run_csv(CsvRequest(csv=CSV, **SCENARIO))
        self.assertEqual(graph["results"]["replay_inventory"]["forecast"]["summary"], jsonable_encoder(expected["forecast"]["summary"]))

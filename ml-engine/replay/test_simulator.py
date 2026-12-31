from datetime import date, timedelta
import unittest

from replay.api import DemoRequest, run_demo
from replay.simulator import simulate


class ReplayTests(unittest.TestCase):
    def test_hand_calculated_ledger(self):
        run = run_demo(DemoRequest(schema_version=1, sample_id="demand-spike"))
        fields = ("received", "target", "ordered", "fulfilled", "lost", "closing_stock", "cost")
        for policy, expected in {
            "baseline": [(0, 3, 0, 3, 1, 0, 5), (0, 3, 3, 0, 1, 0, 5)],
            "forecast": [(0, 4, 1, 3, 1, 0, 5), (1, 5, 4, 1, 0, 0, 0)],
        }.items():
            actual = [tuple(row[field] for field in fields) for row in run[policy]["ledger"]]
            self.assertEqual(actual, expected)
            for row in run[policy]["ledger"]:
                self.assertEqual(row["opening_stock"] + row["received"], row["fulfilled"] + row["closing_stock"])
        self.assertEqual(run["baseline"]["summary"]["ending_inbound"], 3)
        self.assertEqual(run["forecast"]["summary"]["ending_inbound"], 4)
        self.assertEqual(run["baseline"]["summary"]["fill_rate"], 0.6)
        self.assertEqual(run["forecast"]["summary"]["fill_rate"], 0.8)
        self.assertEqual(run["delta"]["cost"], -5)

    def test_same_week_demand_cannot_change_orders(self):
        request = DemoRequest(schema_version=1, sample_id="demand-spike")
        weeks = [date(2025, 1, 6) + timedelta(weeks=i) for i in range(6)]
        assumptions = request.model_dump()
        for forecast in (True, False):
            first = simulate(weeks, [2, 2, 2, 2, 4, 1], assumptions, forecast)
            second = simulate(weeks, [2, 2, 2, 2, 4, 999], assumptions, forecast)
            self.assertEqual(
                [row["ordered"] for row in first["ledger"]],
                [row["ordered"] for row in second["ledger"]],
            )

    def test_baseline_can_win_and_results_are_reproducible(self):
        request = DemoRequest(schema_version=1, sample_id="demand-drop")
        first, second = run_demo(request), run_demo(request)
        self.assertGreater(first["delta"]["cost"], 0)
        self.assertNotEqual(first.pop("run_id"), second.pop("run_id"))
        self.assertEqual(first, second)

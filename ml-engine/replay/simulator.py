from datetime import date, timedelta
from fractions import Fraction
from functools import lru_cache
from math import ceil


@lru_cache(maxsize=2048)
def trailing_forecast(observations):
    """Cache only the numeric four-week window, independent of policy and cost."""
    return Fraction(sum(observations), 4)


def forecast_target(history, assumptions):
    return ceil(trailing_forecast(tuple(history)) * (assumptions["lead_time"] + 1)) + assumptions["safety_stock"]


def draft_order(weeks, demand, assumptions):
    week = weeks[-1] + timedelta(weeks=1)
    target = forecast_target(demand[-4:], assumptions)
    stock = assumptions["current_stock"]
    inbound = assumptions["current_inbound"]
    prior = sum(demand[-5:-1]) / 4
    return {
        "week": week, "target": target, "on_hand": stock, "inbound": inbound,
        "ordered": max(0, target - stock - inbound), "previous_forecast": prior,
        "previous_actual": demand[-1], "variance": demand[-1] - prior,
        "previous_week": weeks[-1], "next_forecast": sum(demand[-4:]) / 4,
    }


def simulate(weeks, demand, assumptions, use_forecast, external=None):
    on_hand = assumptions["initial_stock"]
    lead_time = assumptions["lead_time"]
    inbound = {}
    for order in assumptions.get("initial_inbound", []):
        arrival = date.fromisoformat(order["arrival"])
        inbound[arrival] = inbound.get(arrival, 0) + order["units"]
    ledger = []
    for index in range(4, len(weeks)):
        week = weeks[index]
        history = demand[index - 4:index]
        imported = external.get(week) if external is not None else None
        forecast = imported["units"] if imported else trailing_forecast(tuple(history))
        target = assumptions["baseline_target"]
        if use_forecast:
            target = ceil(forecast * (lead_time + 1)) + assumptions["safety_stock"]

        opening = on_hand
        received = inbound.pop(week, 0)
        on_hand += received
        outstanding = sum(inbound.values())
        position = on_hand + outstanding
        ordered = max(0, target - position)
        arrival = None
        if ordered:
            arrival = week + timedelta(weeks=lead_time)
            inbound[arrival] = inbound.get(arrival, 0) + ordered

        observed = demand[index]
        fulfilled = min(on_hand, observed)
        lost = observed - fulfilled
        on_hand -= fulfilled
        priced = assumptions["holding_cost"] is not None and assumptions["shortage_cost"] is not None
        holding = on_hand * assumptions["holding_cost"] if priced else None
        shortage = lost * assumptions["shortage_cost"] if priced else None
        ledger.append({
            "week": week, "opening_stock": opening, "received": received,
            "outstanding_before_order": outstanding, "position": position,
            "forecast": float(forecast) if use_forecast else None,
            "forecast_inputs": [
                {"week": date, "demand": units}
                for date, units in zip(weeks[index - 4:index], history)
            ] if use_forecast and not imported else [],
            "forecast_cutoff": imported["issued"] if imported else weeks[index - 1] if use_forecast else None,
            "target": target, "ordered": ordered, "arrival": arrival,
            "demand": observed, "fulfilled": fulfilled, "lost": lost,
            "closing_stock": on_hand, "holding_cost": holding,
            "shortage_cost": shortage, "cost": holding + shortage if priced else None,
        })

    total_demand = sum(row["demand"] for row in ledger)
    filled = sum(row["fulfilled"] for row in ledger)
    return {
        "ledger": ledger,
        "summary": {
            "fill_rate": filled / total_demand if total_demand else None,
            "stockout_weeks": sum(row["lost"] > 0 for row in ledger),
            "mean_closing_stock": sum(row["closing_stock"] for row in ledger) / len(ledger),
            "forecast_mae": (
                sum(abs(row["forecast"] - row["demand"]) for row in ledger) / len(ledger)
                if use_forecast else None
            ),
            "holding_cost": sum(row["holding_cost"] for row in ledger) if priced else None,
            "shortage_cost": sum(row["shortage_cost"] for row in ledger) if priced else None,
            "cost": sum(row["cost"] for row in ledger) if priced else None,
            "ending_stock": on_hand,
            "ending_inbound": sum(inbound.values()),
            "inbound_schedule": [
                {"arrival": arrival, "units": units}
                for arrival, units in sorted(inbound.items())
            ],
        },
    }

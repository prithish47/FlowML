from datetime import date, datetime, timedelta, timezone
from math import ceil
from hashlib import sha256
import csv
from io import StringIO
import json
from pathlib import Path
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from .datasets import DatasetError, parse_external_forecasts, parse_weekly_csv
from .simulator import draft_order, simulate

router = APIRouter()
samples_path = Path(__file__).resolve().parents[2] / "shared/fixtures/replay-samples.json"
SAMPLES = json.loads(samples_path.read_text(encoding="utf-8"))
Quantity = Annotated[int, Field(strict=True, ge=0, le=10000)]


class Scenario(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    schema_version: Literal[1]
    initial_stock: Quantity = 3
    baseline_target: Quantity | None = 3
    safety_stock: Quantity = 0
    lead_time: Annotated[int, Field(strict=True, ge=1, le=12)] = 1
    holding_cost: Quantity | None = 1
    shortage_cost: Quantity | None = 5


class DemoRequest(Scenario):
    sample_id: Literal["demand-spike", "demand-drop"]


class CsvColumns(BaseModel):
    model_config = ConfigDict(extra="forbid")
    week: str
    sku: str
    quantity: str


class InboundOrder(BaseModel):
    model_config = ConfigDict(extra="forbid")
    arrival: Annotated[str, Field(pattern=r"^\d{4}-\d{2}-\d{2}$")]
    units: Annotated[int, Field(strict=True, gt=0, le=1000000)]


class CsvRequest(Scenario):
    csv: Annotated[str, Field(min_length=1, max_length=250000)]
    forecast_csv: Annotated[str, Field(max_length=150000)] | None = None
    columns: CsvColumns
    quantity_kind: Literal["demand", "sales"]
    confirm_no_inbound: bool = False
    initial_inbound: Annotated[list[InboundOrder], Field(max_length=100)] = Field(default_factory=list)
    current_stock: Quantity | None = None
    current_inbound: Quantity = 0
    parent_run_id: Annotated[str, Field(max_length=64)] | None = None
    evaluation_start: Annotated[str, Field(pattern=r"^\d{4}-\d{2}-\d{2}$")] | None = None
    evaluation_end: Annotated[str, Field(pattern=r"^\d{4}-\d{2}-\d{2}$")] | None = None


def replay(assumptions, label, weeks, demand, warnings, evaluation=None, external=None):
    date_strings = [week.isoformat() for week in weeks]
    start, end = evaluation or (4, len(weeks) - 1)
    period = {"start": date_strings[start], "end": date_strings[end]}
    replay_weeks, replay_demand = weeks[start - 4:end + 1], demand[start - 4:end + 1]
    baseline = (
        simulate(replay_weeks, replay_demand, assumptions, use_forecast=False)
        if assumptions["baseline_target"] is not None else None
    )
    forecast = simulate(replay_weeks, replay_demand, assumptions, use_forecast=True)
    forecast_summary = forecast["summary"]
    fixed = baseline["summary"] if baseline else {}
    return {
        "schema_version": 1,
        "run_id": str(uuid4()),
        "engine_version": "1",
        "dataset_fingerprint": sha256(json.dumps(
            [label, [week.isoformat() for week in weeks], demand, assumptions.get("quantity_kind")],
            sort_keys=True,
        ).encode()).hexdigest(),
        "sample_label": label,
        "assumptions": {
            "initial_inbound": [], **assumptions, "cost_unit": "credits",
            "review_interval_weeks": 1, "warmup_weeks": 4,
        },
        "warnings": warnings,
        "evaluation_period": period,
        "baseline": baseline,
        "forecast": forecast,
        "external_forecast": simulate(replay_weeks, replay_demand, assumptions, use_forecast=True, external=external)
        if external is not None else None,
        "delta": {
            "cost": forecast_summary["cost"] - fixed["cost"]
            if fixed.get("cost") is not None and forecast_summary["cost"] is not None else None,
            "fill_rate": forecast_summary["fill_rate"] - fixed["fill_rate"]
            if fixed.get("fill_rate") is not None else None,
        },
    }


@router.post("/replay")
def run_demo(request: DemoRequest):
    sample = SAMPLES[request.sample_id]
    demand = sample["demand_units"]
    start = date.fromisoformat(sample["first_week"])
    weeks = [start + timedelta(weeks=index) for index in range(len(demand))]
    return replay(request.model_dump(), sample["label"], weeks, demand,
                  ["Synthetic demand. Costs are modeled in sample credits."])


@router.post("/replay/csv")
def run_csv(request: CsvRequest):
    try:
        sku, weeks, demand = parse_weekly_csv(request.csv, request.columns.model_dump())
        if not request.initial_inbound and not request.confirm_no_inbound:
            raise DatasetError("Enter inbound orders or confirm zero historical inbound.", "initial_inbound")
        if request.initial_inbound and request.confirm_no_inbound:
            raise DatasetError("Uncheck zero historical inbound when orders are listed.", "initial_inbound")
        today = datetime.now(timezone.utc).date()
        current_week = today - timedelta(days=today.weekday())
        if weeks[-1] >= current_week:
            raise DatasetError(f"Actuals must be from completed UTC weeks before {current_week}.")
        dates = [week.isoformat() for week in weeks]
        if request.evaluation_start and request.evaluation_start not in dates[4:]:
            raise DatasetError("Start on a CSV week with four preceding weeks.", "evaluation_start")
        if request.evaluation_end and request.evaluation_end not in dates[4:]:
            raise DatasetError("End on an evaluation week in the CSV.", "evaluation_end")
        start = dates.index(request.evaluation_start) if request.evaluation_start else 4
        end = dates.index(request.evaluation_end) if request.evaluation_end else len(weeks) - 1
        if start > end:
            raise DatasetError("The end week must be on or after the start week.", "evaluation_end")
        external = parse_external_forecasts(request.forecast_csv, sku) if request.forecast_csv else None
        if external is not None:
            for week in weeks[start:end + 1]:
                if week not in external:
                    raise DatasetError(f"No forecast issued before the week of {week} for {sku}.",
                                       "forecast_csv")
        for order in request.initial_inbound:
            try:
                arrival = date.fromisoformat(order.arrival)
                if arrival.weekday() != 0 or arrival < weeks[start]:
                    raise ValueError
            except ValueError:
                raise DatasetError("Inbound dates must be Mondays on or after the first evaluation week.",
                                   "initial_inbound") from None
    except (DatasetError, csv.Error) as error:
        raise HTTPException(422, detail=[{
            "loc": ["body", getattr(error, "field", "csv")],
            "row": getattr(error, "row", None),
            "msg": str(error),
        }]) from error
    assumptions = request.model_dump(exclude={"csv", "forecast_csv"})
    warnings = ["Historical replay uses a reconstructed policy and fixed lead time."]
    if request.quantity_kind == "sales":
        warnings.append("Exploratory: sales can understate demand during stockouts. Treat the order as a draft.")
        assumptions.update(holding_cost=None, shortage_cost=None)
    if request.parent_run_id:
        warnings.append("Exploratory: this scenario was forked from a prior run.")
    result = replay(assumptions, sku, weeks, demand, warnings, evaluation=(start, end), external=external)
    if request.current_stock is not None:
        result["draft"] = draft_order(weeks, demand, assumptions)
        next_week = result["draft"]["week"]
        result["draft"]["review_mode"] = "current" if next_week == current_week else "retrospective"
        if external and next_week in external:
            forecast = external[next_week]["units"]
            target = ceil(forecast * (request.lead_time + 1)) + request.safety_stock
            result["external_draft"] = {
                "forecast": float(forecast), "issued": external[next_week]["issued"], "target": target,
                "ordered": max(0, target - request.current_stock - request.current_inbound),
            }
    return result


class BatchSource(BaseModel):
    model_config = ConfigDict(extra="forbid")
    csv: Annotated[str, Field(min_length=1, max_length=250000)]
    columns: CsvColumns


@router.post("/replay/batch-source")
def prepare_batch(source: BatchSource):
    """Split a CSV into independent SKU inputs for the standard replay endpoint."""
    try:
        reader = csv.DictReader(StringIO(source.csv.lstrip("\ufeff"), newline=""), strict=True)
        columns = list(source.columns.model_dump().values())
        headers = reader.fieldnames or []
        if len(set(columns)) != 3 or len(set(headers)) != len(headers) or not set(columns) <= set(headers):
            raise ValueError("Map three distinct columns from a CSV with unique headers.")
        groups = {}
        for row in reader:
            if None in row or any(value is None for value in row.values()):
                raise ValueError(f"Row {reader.line_num} has the wrong number of fields.")
            sku = row[source.columns.sku].strip()
            if not sku:
                raise ValueError(f"Row {reader.line_num} has an empty SKU.")
            groups.setdefault(sku, []).append({column: row[column] for column in columns})
            if len(groups) > 25 or len(groups[sku]) > 260:
                raise ValueError("Batch limit is 25 SKUs and 260 weeks per SKU.")
        if not groups:
            raise ValueError("The CSV contains no data rows.")
    except (ValueError, csv.Error) as error:
        raise HTTPException(422, detail=[{"loc": ["body", "csv"], "msg": str(error)}]) from error

    result = []
    for sku, records in groups.items():
        output = StringIO(newline="")
        writer = csv.DictWriter(output, fieldnames=columns)
        writer.writeheader()
        writer.writerows(records)
        result.append({"sku": sku, "csv": output.getvalue()})
    return {"items": result}

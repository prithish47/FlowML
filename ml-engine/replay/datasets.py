"""Parse the bounded, mapped weekly CSV accepted by inventory replay."""
import csv
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation
from fractions import Fraction
from io import StringIO


class DatasetError(ValueError):
    def __init__(self, message, field="csv", row=None):
        super().__init__(message)
        self.field = field
        self.row = row


def parse_weekly_csv(content, columns):
    reader = csv.DictReader(StringIO(content.lstrip("\ufeff"), newline=""), strict=True)
    records = {}
    sku = None
    if not reader.fieldnames or len(set(reader.fieldnames)) != len(reader.fieldnames):
        raise DatasetError("Provide a CSV with unique header names.")
    if len(set(columns.values())) != 3 or not all(name in reader.fieldnames for name in columns.values()):
        raise DatasetError("Map the week, SKU and quantity to three existing columns.", "columns")
    for record in reader:
        row = reader.line_num
        if len(records) >= 260:
            raise DatasetError("Use at most 260 weekly rows.", row=row)
        if None in record or any(value is None for value in record.values()):
            raise DatasetError("This row has a different number of columns than the header.", row=row)
        try:
            raw_week = record[columns["week"]].strip()
            week = date.fromisoformat(raw_week)
            quantity = int(record[columns["quantity"]].strip())
            if raw_week != week.isoformat() or week.weekday() != 0 or not 0 <= quantity <= 1000000:
                raise ValueError
        except ValueError:
            raise DatasetError("Use a Monday in YYYY-MM-DD format and a whole quantity from 0 to 1,000,000.", row=row) from None
        row_sku = record[columns["sku"]].strip()
        if not row_sku or (sku is not None and row_sku != sku):
            raise DatasetError("Use one nonempty SKU throughout this CSV.", row=row)
        if week in records:
            raise DatasetError("Remove the duplicate week.", row=row)
        sku = row_sku
        records[week] = quantity

    weeks = sorted(records)
    if len(weeks) < 5:
        raise DatasetError("Provide four warm-up weeks and at least one evaluation week.")
    for previous, current in zip(weeks, weeks[1:]):
        if (current - previous).days != 7:
            raise DatasetError(f"Missing week after {previous}. Add an explicit zero row only if demand was zero.")
    if weeks[-1] > date.max - timedelta(weeks=13):
        raise DatasetError("Use dates that leave room for supplier arrivals.")
    return sku, weeks, [records[week] for week in weeks]


def parse_external_forecasts(content, sku):
    """Keep the latest forecast issued before each target week began."""
    reader = csv.DictReader(StringIO(content.lstrip("\ufeff"), newline=""), strict=True)
    columns = {"sku", "issued_on", "week_start", "forecast_units"}
    headers = reader.fieldnames or []
    if not columns <= set(headers) or len(headers) != len(set(headers)):
        raise DatasetError("Required forecast columns: sku, issued_on, week_start, forecast_units.", "forecast_csv")
    forecasts = {}
    seen = set()
    for row in reader:
        line = reader.line_num
        if None in row or any(value is None for value in row.values()):
            raise DatasetError("Forecast row does not match the header.", "forecast_csv", line)
        if row["sku"].strip() != sku:
            continue
        try:
            issued = date.fromisoformat(row["issued_on"].strip())
            week = date.fromisoformat(row["week_start"].strip())
            quantity = Decimal(row["forecast_units"].strip())
            if (issued.isoformat() != row["issued_on"].strip() or week.isoformat() != row["week_start"].strip()
                    or not quantity.is_finite() or not 0 <= quantity <= 1000000
                    or quantity.as_tuple().exponent < -6 or week.weekday() != 0):
                raise ValueError
        except (ValueError, InvalidOperation):
            raise DatasetError("Use YYYY-MM-DD dates, a Monday target and a forecast between 0 and 1,000,000 with at most six decimal places.",
                               "forecast_csv", line) from None
        if issued >= week:
            continue
        if (week, issued) in seen:
            raise DatasetError("Duplicate forecast for the same SKU, target and issue date.", "forecast_csv", line)
        seen.add((week, issued))
        if week not in forecasts or issued > forecasts[week]["issued"]:
            forecasts[week] = {"issued": issued, "units": Fraction(quantity)}
    return forecasts

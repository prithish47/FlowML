"""Parse the bounded, mapped weekly CSV accepted by inventory replay."""
import csv
from datetime import date, timedelta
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

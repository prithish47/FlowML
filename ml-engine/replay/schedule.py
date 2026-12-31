"""Run an explicitly enabled, self-hosted CSV refresh. Invoke from cron."""
import argparse
from datetime import date, timedelta
import json
import os
from pathlib import Path
import sqlite3
import sys
import time

from .api import CsvRequest, run_csv

MAX_ATTEMPTS = 3
MAX_BYTES = 250000


def tick(config, config_dir, connection, today):
    if config.get("enabled") is not True:
        return {"status": "paused"}

    week = today - timedelta(days=today.weekday())
    key = week.isoformat()
    connection.execute("BEGIN IMMEDIATE")
    row = connection.execute("SELECT attempts, status FROM refreshes WHERE week = ?", (key,)).fetchone()
    attempts = row[0] if row else 0
    if row and (row[1] == "completed" or attempts >= MAX_ATTEMPTS):
        connection.rollback()
        return {"status": "already_reported" if row[1] == "completed" else "retry_limit", "week": key}

    try:
        source = (config_dir / config["source_file"]).resolve()
        with source.open("rb") as csv_file:
            raw = csv_file.read(MAX_BYTES + 1)
        if len(raw) > MAX_BYTES:
            raise ValueError("CSV exceeds 250 KB.")
        request = CsvRequest(csv=raw.decode("utf-8-sig"), **config["scenario"])
        if request.current_stock is None:
            raise ValueError("Set current_stock in the scenario before enabling the job.")
        replay = run_csv(request)
        latest = date.fromisoformat(str(replay["draft"]["previous_week"]))
        previous_week = week - timedelta(weeks=1)
        if latest != previous_week:
            raise ValueError(f"Expected complete data through {previous_week}. Latest CSV week is {latest}.")
        if config.get("stock_as_of") != key:
            raise ValueError(f"Confirm current stock and inbound quantities for {key} in stock_as_of.")
        report = {
            "status": "completed", "week": key, "sku": replay["sample_label"],
            "dataset_fingerprint": replay["dataset_fingerprint"], "draft": replay["draft"],
            "warnings": replay["warnings"],
        }
    except Exception as error:
        report = {"status": "needs_attention", "week": key, "warning": str(error)}

    connection.execute(
        """INSERT INTO refreshes (week, attempts, status, report) VALUES (?, ?, ?, ?)
           ON CONFLICT(week) DO UPDATE SET attempts=excluded.attempts,
           status=excluded.status, report=excluded.report""",
        (key, attempts + 1, report["status"], json.dumps(report, default=str)),
    )
    connection.commit()
    return report


def run_once(config_path, state_path, latest=False):
    with sqlite3.connect(state_path, timeout=10) as connection:
        connection.execute(
            """CREATE TABLE IF NOT EXISTS refreshes (
                week TEXT PRIMARY KEY, attempts INTEGER NOT NULL,
                status TEXT NOT NULL, report TEXT NOT NULL
            )"""
        )
        if latest:
            row = connection.execute("SELECT report FROM refreshes ORDER BY week DESC LIMIT 1").fetchone()
            return json.loads(row[0]) if row else {"status": "no_reports"}
        config = json.loads(config_path.read_text(encoding="utf-8"))
        return tick(config, config_path.parent, connection, date.today())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("config", type=Path)
    parser.add_argument("--latest", action="store_true", help="Read the most recent stored report")
    parser.add_argument("--state", type=Path, help="Path to the report database")
    parser.add_argument("--watch", action="store_true", help="Check the configured connector once per day")
    args = parser.parse_args()
    if args.latest and args.watch:
        parser.error("--latest and --watch are mutually exclusive")
    config_path = args.config.resolve()
    state_path = args.state or config_path.with_suffix(".sqlite3")
    os.umask(0o077)
    while True:
        try:
            report = run_once(config_path, state_path, args.latest)
        except (OSError, ValueError, sqlite3.Error) as error:
            report = {"status": "needs_attention", "warning": str(error)}
        print(json.dumps(report, default=str), flush=True)
        if not args.watch:
            return int(report["status"] == "needs_attention")
        time.sleep(24 * 60 * 60)


if __name__ == "__main__":
    sys.exit(main())

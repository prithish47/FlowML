# FlowML

**A visual machine learning workspace for building pipelines and replaying inventory decisions.**

Would a different reorder rule have prevented last month's stockouts? Would it have left you with more stock to carry? FlowML lets you replay those decisions week by week, compare the trade-offs, and use what you learned to draft the next order.

[Quick start](#quick-start) · [Inventory workflow](#inventory-workflow) · [Visual pipelines](#visual-pipelines) · [Architecture](#architecture) · [Verification](docs/inventory-verification.md)

## What you can do

| I want to… | Open | What you get |
| --- | --- | --- |
| See how an inventory replay works | `/replay` | Two bundled scenarios you can run without an account |
| Compare policies using my own data | `/replay/workspace` | A weekly timeline, side-by-side results, and downloadable ledgers |
| Review my next reorder | `/replay/workspace` | A draft that accounts for stock on hand, inbound units, pack sizes, and supplier limits |
| Compare several SKUs under the same assumptions | `/replay/batch` | Progress and individual ledgers for up to 25 SKUs |
| Build and save a visual ML workflow | `/` | A signed-in editor with typed connections, run logs, metrics, and model artifacts |

## Inventory workflow

```mermaid
flowchart LR
    A[Weekly demand or sales CSV] --> C[Replay inventory decisions]
    B[Optional external forecast CSV] --> C
    C --> D[Compare orders, stock and shortages]
    D --> E[Review the next reorder]
    D --> F[Save as a visual pipeline]
    E --> G[Record your decision and refresh next week]
```

1. **Load weekly data.** Start with the [sample demand CSV](frontend/public/samples/weekly-demand.csv) and its [matching forecast CSV](frontend/public/samples/weekly-forecast.csv), or map your own columns in the workspace. Single-SKU replay needs consecutive Monday rows, including four warm-up weeks. Historical actuals must come from completed weeks in UTC.
2. **Compare reorder rules.** Run a fixed target, a trailing four-week forecast, and optionally a forecast from a spreadsheet or another ML tool. Each rule starts with the same stock, inbound orders, and lead time, then follows its own simulated inventory.
3. **Inspect a decision.** Pick a week to see what information was available, how much each rule ordered, when it arrived, and what went unfilled. Compare fill rate, stock carried, and modeled costs when you supply cost inputs. Export the full ledger or reopen a saved scenario to change an assumption.
4. **Draft the next order.** Enter current stock and inbound quantities. Set pack sizes and supplier minimums or maximums, accept the suggested quantity or record an override, and export your draft. The browser preserves individual review revisions. After a CSV refresh, FlowML compares observed demand or sales with a review forecast recorded before that week.

### Compare a forecast you already have

| CSV | Default headers |
| --- | --- |
| Weekly actuals | `week_start,sku,demand_units` |
| External forecast | `sku,issued_on,week_start,forecast_units` |

Use `YYYY-MM-DD` dates. FlowML selects the latest forecast issued **before** the target Monday. If a selected week lacks an eligible forecast, shorten the evaluation period or supply the missing forecast. The imported value is treated as a weekly rate across the lead and review window.

When using units sold as a demand proxy, remember that stockouts can hide demand. Replay results describe modeled outcomes under your assumptions. Drafts are for review and never place orders.

## Quick start

You need Docker and Docker Compose. Clone the current feature branch, or switch to it in your existing checkout.

```bash
git clone --branch flowml-complete https://github.com/prithish47/FlowML.git
cd FlowML
```

Create a private `.env` at the repository root. Set `JWT_SECRET` to a long random value generated with `openssl rand -hex 32` or `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Keep that file out of Git.

```bash
docker compose --profile app up -d --build
```

Open the [sample replay](http://localhost:3000/replay), [CSV workspace](http://localhost:3000/replay/workspace), or [pipeline editor](http://localhost:3000). If port 3000 is occupied, set `FLOWML_WEB_PORT` in the root `.env` and use the new port.

| Setting | When to use it |
| --- | --- |
| `JWT_SECRET` | Required for account and pipeline features |
| `MONGODB_URI` | Optional. Use your Atlas URI or another MongoDB instance. Compose uses the bundled MongoDB service by default. |
| `GEMINI_API_KEY` | Optional. Enables AI pipeline generation and explanations. |
| `FLOWML_WEB_PORT` | Optional. Changes the local web port from 3000. |

Account data, uploads, and model artifacts are stored in Docker volumes. Stop the stack with `docker compose --profile app down` to keep those volumes. If your network requires a custom package registry CA, add `-f compose.yml -f compose.cloud.yml` before the profile and set `FLOWML_CA_BUNDLE` to your trusted PEM bundle when it differs from the Linux default.

<details>
<summary>Run the services directly for development</summary>

Use Node.js 24 and Python 3.12. Start each block in its own terminal from the repository root.

```bash
cd ml-engine
python -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
python -m uvicorn main:app --host 127.0.0.1 --port 5001
```

```bash
cd backend
npm ci
npm start
```

```bash
cd frontend
npm ci
npm run dev
```

For account features, copy [`backend/.env.example`](backend/.env.example) to `backend/.env` and configure a JWT secret and MongoDB URI. For guest sample replay only, start Express with `FLOWML_DEMO_ONLY=1 npm start`. Keep the engine private. Pipeline uploads and model downloads require an owner account and expire after seven days.

If the workspace cannot reach Atlas, start loopback MongoDB with `docker compose up -d --wait mongo`, set `FLOWML_DATABASE_MODE=local` in `backend/.env`, and restart Express. Remove that override to use the configured URI again. Check `/api/health` for the database status.

</details>

## Visual pipelines

The editor lets you connect dataset, preparation, training, and evaluation nodes. For example, branch a train/test split into Linear Regression and Random Forest models, evaluate each, then compare the results. The engine validates dependencies and ports, fits learned preprocessing on training data, and returns metrics appropriate to the task. Classification includes macro F1 and a confusion matrix. Regression includes MAE, RMSE, and R².

To bring inventory into the same workflow, connect a raw weekly CSV directly to **Inventory Replay** or choose **Create visual pipeline** from a completed CSV scenario. The editor runs the same evaluator and exposes the policy results and ledger in **Evaluation**. Undo and redo help with editing, and the node library supports keyboard-based creation.

## Scheduled refreshes

The optional self-hosted scheduler reads a local CSV and saves a draft report in SQLite. It checks for the prior completed week and a current stock snapshot, bounds retries, and keeps one completed report per week. It can run without a browser tab; interactive batch replay stays in the browser.

<details>
<summary>Configure the read-only CSV connector</summary>

Create `replay-input/config.json` and put your weekly source CSV alongside it. The directory is ignored by Git.

```json
{
  "enabled": false,
  "source_file": "weekly-demand.csv",
  "stock_as_of": "2025-02-17",
  "scenario": {
    "schema_version": 1,
    "columns": {"week": "week_start", "sku": "sku", "quantity": "demand_units"},
    "quantity_kind": "demand",
    "confirm_no_inbound": true,
    "initial_stock": 3,
    "baseline_target": 3,
    "lead_time": 1,
    "safety_stock": 0,
    "holding_cost": null,
    "shortage_cost": null,
    "current_stock": 3,
    "current_inbound": 0
  }
}
```

Replace the example stock date with the current UTC week's Monday, verify stock and inbound quantities, and set `enabled` to true.

```bash
docker compose --profile scheduler up -d --build replay-scheduler
docker compose --profile scheduler run --rm replay-scheduler /input/config.json --state /reports/replays.sqlite3 --latest
```

The worker checks at startup and daily in UTC, mounts input read-only, and stores reports in a named volume. Set `enabled` to false or stop the service to pause it. For a direct install, run `python -m replay.schedule /path/to/config.json` from `ml-engine/` with your Python environment active; add `--latest` to read the last report.

</details>

## Architecture

```mermaid
flowchart LR
    UI[React and React Flow] --> API[Express API]
    API --> DB[(MongoDB)]
    API --> Engine[FastAPI and Python]
    Engine --> DAG[Typed pipeline runner]
    Engine --> Replay[Inventory evaluator]
    DAG --> Replay
    UI --> Browser[(Browser review history)]
```

| Directory | Responsibility |
| --- | --- |
| [`frontend/`](frontend/) | React editor, inventory workspace, charts, and browser history |
| [`backend/`](backend/) | Authentication, owner-scoped workflows, uploads, and saved runs |
| [`ml-engine/`](ml-engine/) | Graph validation and execution, scikit-learn, replay, and scheduling |
| [`shared/`](shared/) | Node definitions, request schemas, and replay fixtures |
| [`docs/`](docs/) | Verification commands, results, and implementation limits |

The core workflow runs self-hosted without paid APIs. The [verification notes](docs/inventory-verification.md) record the backend, frontend, ML engine, and Chromium checks, along with what remains unverified. See the [improvement plan](Improvement_plan.md) for the project roadmap.

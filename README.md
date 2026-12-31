# FlowML

## Run the complete app on your laptop

Install Docker and Docker Compose. From the repository root, create a private `.env` containing `JWT_SECRET` set to a long random value. For example, generate a value with `openssl rand -hex 32` or `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. The repository ignores `.env`.

```bash
docker compose --profile app up -d --build
```

Open [FlowML](http://localhost:3000), [sample replay](http://localhost:3000/replay), or the [CSV workspace](http://localhost:3000/replay/workspace). The stack includes MongoDB and persists account data, uploads, and model artifacts in Docker volumes. Set `MONGODB_URI` in the root `.env` to use Atlas or another MongoDB server. `GEMINI_API_KEY` is optional and only needed for AI features. If port 3000 is occupied, set `FLOWML_WEB_PORT` in the root `.env`.

Stop the app with `docker compose --profile app down`. This keeps the named volumes. On networks that require a custom package registry CA, add `-f compose.yml -f compose.cloud.yml` before the profile and set `FLOWML_CA_BUNDLE` to the trusted PEM bundle when it differs from the Linux default.


A visual, no-code platform for building and running machine learning pipelines. Instead of writing code in notebooks, you drag ML operations onto a canvas, connect them, configure them, and hit run.

## The idea

Every ML workflow is fundamentally the same graph — data goes in, gets cleaned, gets split, a model trains on it, and you evaluate the results. But we write this as code every single time, managing imports, variable names, execution order, and error handling manually.

FlowML makes that graph *literal*. Each operation is a node on a canvas. You connect nodes with edges to define data flow. The system handles the rest — it figures out the correct execution order, passes data between steps, and gives you results with interactive charts.

The core of this project is the **pipeline execution engine**. It's not a UI wrapper around sklearn. It's a real DAG runtime.

## How the engine works

When you hit "Run", this is what happens:

1. **The frontend sends the graph** (nodes + edges) to the backend, which forwards it to the Python ML engine.
2. **The engine validates the DAG** — checks for cycles, orphan nodes, and structural issues.
3. **Topological sort** determines execution order. A model node won't run before the split node that feeds it.
4. **Nodes execute sequentially** in dependency order. Each node receives the merged outputs of all its parent nodes as input.
5. **Results flow back** — metrics, charts, feature importance, model artifacts — all rendered in the UI.

The key design choice: **deep-merging parent outputs**. When a node has multiple parents (like a comparison node receiving metrics from two different evaluators), all parent outputs get merged into a single input dict. This is what makes branching pipelines possible without any special-case logic.

## The node system

Every ML operation is an "executor" — a single Python function that takes inputs, config, and returns outputs. The executor registry maps node types to functions:

```python
EXECUTORS = {
    "csv_upload": execute_csv_upload,
    "remove_nulls": execute_remove_nulls,
    "train_test_split": execute_train_test_split,
    "linear_regression": execute_linear_regression,
    "random_forest": execute_random_forest,
    "accuracy": execute_accuracy,
    "model_comparison": execute_model_comparison,
    ...
}
```

Adding a new node type is just writing one function and adding one line to this dict. The canvas, the runner, the validation — everything else picks it up automatically.

**Available nodes:**

| Category | Nodes | What they do |
|----------|-------|-------------|
| Input | CSV Upload, Sample Dataset | Load data (user files or built-in Iris/Housing) |
| Preprocessing | Remove Nulls, Min-Max Scaler | Clean and normalize data |
| Splitting | Train/Test Split | Configurable ratio and random state |
| Models | Linear Regression, Random Forest, XGBoost | Train with auto-detected problem type |
| Evaluation | Accuracy/Metrics | R², RMSE, MAE with charts |
| Comparison | Model Comparison | Rank N models, pick the best |

## Multi-model comparison

You can build branching pipelines that train multiple models in parallel, evaluate each one independently, and then converge into a comparison node:

```
                    ┌── Linear Regression ── Evaluator ──┐
Data → Clean → Split                                      → Comparison → Best Model
                    └── Random Forest ────── Evaluator ──┘
```

The comparison node aggregates metrics from all branches and ranks the models. This works because of the deep-merge approach — the runner doesn't care how many parents a node has.

## The canvas

The frontend uses React Flow to render the pipeline as an interactive graph. You can:

- Drag nodes from a sidebar palette onto the canvas
- Connect nodes by dragging between ports
- Configure each node (target column, test split ratio, hyperparameters) via a side panel
- See real-time status on each node during execution (idle → running → success/failed)
- View execution logs in a bottom console panel
- See a metrics dashboard with charts after the run completes

## Additional features

**AI Pipeline Generation** — Instead of building manually, you can type a natural language prompt like *"predict house prices with random forest"* and the system generates a complete pipeline on the canvas. Under the hood, Gemini returns a structured intent, and the backend deterministically maps it to valid nodes and edges. The AI never decides graph structure directly.

**AI Explainability** — A built-in panel that explains your pipeline step-by-step and lets you ask follow-up questions about what each node does. Useful if you're learning ML by building pipelines rather than reading documentation.

**Metrics Dashboard** — After execution, interactive Recharts visualizations show actual vs predicted scatter plots, feature importance bars, and model comparison leaderboards.

## Tech stack

- **Frontend**: React 19, Vite, React Flow, Tailwind CSS, Framer Motion, Recharts
- **Backend**: Node.js, Express, MongoDB, JWT auth
- **ML Engine**: Python, FastAPI, scikit-learn, XGBoost
- **AI**: Google Gemini (for generation and explainability features)

## Running locally

Three terminals:

```bash
# Backend (port 5000)
cd backend && npm install && node server.js

# ML Engine (port 5001)
cd ml-engine && pip install -r requirements.txt && python main.py

# Frontend (port 3000)
cd frontend && npm install && npm run dev
```

Create a `.env` in the backend directory — see `.env.example` for what's needed.

## Project structure

```
FlowML/
├── frontend/          # React app — canvas, nodes, config panels, charts
├── backend/           # Express API — auth, pipeline CRUD, AI endpoints
├── ml-engine/         # FastAPI — DAG engine, executors, model training
└── shared/            # Pipeline schema shared across services
```

## License

MIT

## Try the inventory replay

Start the three processes in separate terminals from the repository root after installing the dependencies.

```bash
cd ml-engine && .venv/bin/python -m uvicorn main:app --host 127.0.0.1 --port 5001
cd backend && FLOWML_DEMO_ONLY=1 npm start
cd frontend && npm run dev
```

Open [Inventory replay](http://localhost:3000/replay). Demo mode serves the bundled scenarios without an account, MongoDB or Gemini. In a regular workspace, the same page is available from sign-in. The two samples demonstrate a forecast rule winning and a fixed rule winning on modeled costs.

Run the replay acceptance fixtures with `cd ml-engine && .venv/bin/python -m unittest replay.test_simulator`.

### Use your own weekly data

Open `/replay/workspace` from the sample page. Supply one SKU with consecutive Monday rows, using the columns `week_start,sku,demand_units` or mapping your own headers. The first four weeks are warm-up. The browser sends the CSV to FlowML's Python engine for calculation and saves the completed scenario and its source CSV in IndexedDB. Reopen a saved run to inspect or branch it. A different dataset fingerprint marks a new version. Use the ledger download to export results and Remove to clear a saved record from that browser.

If the quantity represents sales, select the sales proxy and consider the results exploratory. Stockouts can suppress observed sales. For a weekly refresh, add the last completed week and enter current stock and inbound units to generate a draft order. FlowML shows the latest actual versus the forecast computed from the preceding four weeks.

### Schedule a self-hosted weekly refresh

Save a local JSON configuration outside the repository. The job reads a CSV file and records reports in a private SQLite file next to the configuration. Use a separate config file per SKU.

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

Set the stock date to the current week's Monday, verify stock and inbound units, and set `enabled` to true to opt in. From `ml-engine/`, run `.venv/bin/python -m replay.schedule /path/to/config.json`, or schedule that command daily with cron from the same directory. The job creates at most one completed report per week. It checks for the previous completed week's data and permits up to three attempts. Use the same command with `--latest` to inspect the latest report. Set `enabled` to false to pause the job.

Bind FastAPI to loopback on single-host installs and keep it private on distributed installs. Pipeline uploads and model downloads require an owner account and expire after seven days.

### Workspace MongoDB

The workspace preview can use a persistent loopback MongoDB when the cloud runtime cannot connect to Atlas. From the repository root, start it with `docker compose up -d --wait mongo`. Set `FLOWML_DATABASE_MODE=local` in the ignored `backend/.env`, then restart Express. Existing Atlas connection settings stay in that file. Remove the mode override and restart Express to select the configured URI again.

Check `/api/health` for `database: connected` and `databaseMode: local`. The loopback database uses the Compose volume `flowml-mongo-data`. Workspace accounts and runs live in that volume and are separate from Atlas data. Keep port 27017 bound to loopback.

### Run the scheduled connector with Compose

Put `config.json` and the source CSV in the ignored `replay-input/` folder. Set `source_file` relative to that folder and opt in using `enabled: true`. Start the worker with `docker compose --profile scheduler up -d --build replay-scheduler`. It checks once at startup and once per day in UTC, reloads the config on each check, and has a read-only input mount with no network access.

Use `docker compose --profile scheduler run --rm replay-scheduler /input/config.json --state /reports/replays.sqlite3 --latest` to read the most recent stored report. Reports persist in the `flowml-replay-reports` volume. Set `enabled: false` or stop the scheduler service to pause it.

### Compare multiple SKUs

Open `/replay/batch` to load a CSV containing up to 25 SKUs. Use the same inventory settings for all SKUs in the batch. The UI shows how many SKUs have finished and lets you cancel the remaining requests while keeping completed ledgers available for export. Use the single SKU workspace for custom per-SKU settings, cost comparisons and saved account history.

### Compare forecasts from another tool

In the single-SKU CSV workspace, open the starter demand CSV and the matching forecast CSV, or import files from your spreadsheet or forecasting tool. Use `sku,issued_on,week_start,forecast_units` for forecasts. Use ISO calendar dates, with Monday as the first day of the target week. FlowML selects the latest issue date strictly before each evaluation week starts and reports missing coverage. Select a shorter evaluation period if needed.

The imported policy uses the forecast as a weekly rate over the same lead and review window as the rolling policy. Inspect the largest order differences and export all three ledgers. For a draft order, enter current stock and inbound units. If an eligible forecast exists for the next week, you can choose it, override the suggested quantity, record why, and export the draft. Reviews are saved in the current browser. After refreshing the demand CSV, the review compares the prior recorded forecast with observed demand or sales where the SKU and week match. Drafts do not place orders.

### Inventory workflows and supplier limits

The **Inventory Replay** node connects to a raw weekly CSV in the visual editor. It uses the same engine as the inventory workspace. From a completed CSV scenario, sign in and choose **Create visual pipeline** to save a ready-to-run graph. The editor's **Evaluation** tab shows the order-policy summaries and lets you download the ledger.

In weekly review, enter the units per pack and any supplier minimum or maximum. The draft rounds up to complete packs, then respects the maximum in complete packs. It flags a capped recommendation that leaves part of the target uncovered. Overrides must be zero or a whole-pack quantity within those limits. Saves create individual browser-local revisions. Forecast scoring uses only a revision recorded before the observed week began, and a historical draft is labeled retrospective.

See [inventory verification](docs/inventory-verification.md) for test commands, results, and deployment limits.

# FlowML improvement plan

**Handoff to Sol · Planning only · Baseline local commit `d24a567`**

## Product decision

Help a small online retailer answer **“How much should I reorder this week, and what evidence supports changing my current rule?”** Start with one SKU, one location and a CSV. Inventory is the proposed first market. Demand and willingness to pay still need validation.

The flagship combines **Time Machine** (replay past weeks using only information available then) with **Decision Simulator** (compare ordering rules under the same conditions). **Living Pipelines** later refreshes the recommendation and checks previous forecasts against new observations.

The distinctive interaction is clicking a week where two strategies diverged and seeing the information available that day, the order each rule placed, when it arrived and the resulting shortage or carrying cost. Let the user change one assumption and replay that exact decision. A result that favors keeping the spreadsheet is valuable.

**First milestone for Sol:** ship a deterministic sample replay from Python through Express to a guest results screen. Include a hand-calculated fixture, two policies and a weekly ledger. Defer accounts, AI, custom graphs, schedulers and paid infrastructure for this milestone. Preserve the existing editor.

## 1. Understand the current system

Read these files in order. Paths are relative to this repository. Proposed modules below do not exist yet.

| Start here | Existing behavior | Consequence for implementation |
|---|---|---|
| [Routes](frontend/src/App.jsx), [dashboard](frontend/src/pages/Dashboard.jsx), [API client](frontend/src/utils/api.js) | React + Vite, protected workspace, relative /api requests | Add a separate guest demo route. Keep protected routes protected. |
| [Pipeline state](frontend/src/context/PipelineContext.jsx), [canvas](frontend/src/components/PipelineCanvas.jsx) | Autosaves the graph, marks all nodes running and waits for one response | Separate editable scenarios from immutable results. Report actual execution state. |
| [Node definitions](frontend/src/utils/nodeDefinitions.js), [schema](shared/pipeline_schema.json), [generator](backend/routes/generate.js) | Multiple definitions and conflicting limits | Version the shared contract and validate it on both sides. Keep Gemini optional. |
| [Server](backend/server.js), [uploads](backend/routes/upload.js), [execution](backend/routes/execute.js) | Express handles JWT, Multer and Python requests. Uploads expose paths. Run persistence replaces history. | Add a narrow replay endpoint, private dataset references and append-only runs. |
| [Pipeline model](backend/models/Pipeline.js), [engine API](ml-engine/main.py) | MongoDB stores workflows. FastAPI runs the graph in a thread. | Make the demo independent of Atlas. Bound CPU time and data sizes. |
| [Runner](ml-engine/pipeline_runner.py), [executors](ml-engine/executors.py) | Sequential DAG execution and merged parent dictionaries | Keep replay state inside a dedicated Python module. Model inventory over time inside one operation, without cycles in the DAG. |

Earlier checks found that the frontend built and the Iris API run completed. Atlas DNS failed in this environment. Backend health can still say OK without a database. Authenticated UI and Gemini behavior remain unverified. The checkout was reconstructed from GitHub files. Verify upstream history before publishing any branch.

## 2. Define a trustworthy replay

### Data and assumptions

- Start with weekly rows containing `week_start`, `sku` and `demand_units`. Require one SKU, unique consecutive Monday dates and nonnegative integral quantities. Sort chronologically. Missing weeks require correction or explicit confirmation of zero demand.
- Accept `units_sold` as a separately labeled proxy. Sales during stockouts can understate demand. Flag known stockout weeks, show coverage and suppress claims about recovered sales or realized savings. If availability is unknown, label the whole run exploratory.
- Ask for starting stock at the first evaluation week, inbound orders with arrival dates, lead time in whole weeks (minimum one), weekly review interval fixed at one, safety stock in units and a baseline rule. Explicitly confirm any assumption of zero inbound orders.
- Optional inputs include unit holding cost per week, penalty per unfilled unit and currency. With missing costs, compare physical outcomes only. Keep costs in integer minor units. Never assume the penalty equals retail price.
- First release assumes constant lead time, unlimited supply, lost sales, no returns and no effect of policy on underlying demand. Document excluded costs, including ordering fees and capital constraints. Historical replay estimates outcomes under these assumptions. It cannot establish causal effects.

### Reference algorithm

1. Reserve the first four complete weeks as warm-up for a trailing four-week mean. For each evaluation week t, the forecast may read observations strictly before t. Recompute at each origin. Persist the cutoff and inputs used.
2. Compare a merchant-defined fixed order-up-to level with a forecast rule. For the latter, target units = ceil(mean weekly demand × (lead time + 1)) + safety stock. Both rules see the same demand sequence, initial inventory, inbound schedule and costs. Each maintains its own evolving inventory.
3. At the start of week t, receive due orders. Inventory position = on-hand + remaining inbound. Place max(0, target − position) units, arriving at the start of t + lead time. Only then reveal demand. Fulfilled = min(on-hand, demand). Record unfilled demand as lost, subtract fulfilled units and charge holding cost on closing stock.
4. Store a weekly ledger for each policy with opening stock, receipts, outstanding quantities, forecast, target, order, arrival date, demand, fulfilled units, shortages, closing stock and cost components. Keep ending stock and orders still in transit visible so a short horizon cannot hide commitments.
5. Report fill rate = total fulfilled / total demand, weeks with unmet demand, mean closing inventory, forecast MAE and modeled cost = holding + shortage penalties. Show absolute differences against the baseline. Use “N/A” for zero denominators. Separate forecast errors from policy outcomes. Never declare a winner on forecast accuracy alone.
6. Keep the original baseline immutable. Scenario edits create a new run linked to its parent. Label repeated tuning on the same weeks exploratory. Reserve a later untouched period for final evaluation when enough data exists. Clearly distinguish a reconstructed baseline from actual historical orders.

### Hand-checkable acceptance fixture

Warm-up demand is 2, 2, 2, 2. Start evaluation with 3 units, no inbound, one-week lead time, zero safety stock, fixed baseline target 3, holding cost 1 and shortage penalty 5 in the same units. Evaluate demand 4 then 1.

| Policy | Week | Received | Target | Ordered | Fulfilled | Lost | Closing | Cost |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Fixed | 1 | 0 | 3 | 0 | 3 | 1 | 0 | 5 |
| Forecast | 1 | 0 | 4 | 1 | 3 | 1 | 0 | 5 |
| Fixed | 2 | 0 | 3 | 3 | 0 | 1 | 0 | 5 |
| Forecast | 2 | 1 | 5 | 4 | 1 | 0 | 0 | 0 |

Expected costs are 10 and 5, fill rates 60% and 80%, and ending inbound quantities 3 and 4. These synthetic numbers verify arithmetic only. Changing week 2 demand must leave both orders through week 2 unchanged. Include a second fixture where the baseline wins.

## 3. Architecture and interfaces

Keep React Flow, Recharts, Express and FastAPI. Start with an ordinary bounded request. Add background execution once real workloads justify it.

| Proposed location | Responsibility |
|---|---|
| `shared/replay.schema.json` and `shared/fixtures/` | Versioned input, output, error and fixture contracts. Use the same examples in each layer. |
| `ml-engine/replay/` | Pure functions for validation, rolling forecasts, policies, ledger transitions and summaries. Keep HTTP, storage and UI formatting outside the math. |
| `ml-engine/main.py` | Internal POST /replay with typed validation, row limits and consistent errors. Restrict engine access to the application network. |
| `backend/routes/replays.js` | Public POST /api/replays/demo for bundled sample IDs and bounded parameters only. Later add authenticated POST /api/replays and owner-scoped GET /api/replays/:id. |
| `frontend/src/features/replay/` | Scenario form, weekly comparison, timeline inspector and accessible ledger. Use the existing API client. Never recalculate business metrics in React. |

**Request v1** includes schema version, dataset ID or sample ID, evaluation start/end, initial stock, inbound schedule, lead time, policy configurations, optional costs and parent run ID. The server resolves dataset ownership and computes a content fingerprint. Never accept user-supplied filesystem paths.

**Response v1** includes unique run ID, normalized assumptions, dataset fingerprint, engine and policy versions, warnings, per-policy summaries, paired weekly ledgers and terminal commitments. Use stable error codes with field, row and suggested correction. Distinguish invalid input, unavailable dependencies and timeouts.

**Persistence.** Keep demo runs ephemeral. For local projects use IndexedDB for scenario metadata and explicit export/import, with a local Python service for computation. Disclose where uploaded data is processed. For signed-in projects add a separate immutable Run collection indexed by owner, project and date. Preserve old latest-run records as legacy snapshots with missing provenance clearly marked. Keep artifacts private and scoped by owner/run/node. Provide retention and deletion controls.

**Execution.** Keep scenario settings separate from the graph's visual coordinates. Reuse forecasts when only costs or policy parameters change. Cache by tenant, dataset hash, cutoff, feature configuration, seed and engine version. Later expose replay as a typed graph operation using the same Python functions. Introduce cancellable workers and real progress events for multi-SKU runs.

## 4. Prioritized delivery plan

Each row is a separately reviewable milestone. Avoid coupling the sample demo to a full rewrite of the general ML editor.

| Order | Deliverable | Acceptance gate |
|---|---|---|
| P0.1 | Define the schema, fixtures and Python reference replay. | Match every fixture cell, prevent future data access, conserve stock and reproduce results deterministically. |
| P0.2 | Connect sample replay through FastAPI and Express to a guest page. | A fresh visitor can compare two policies and explain one divergent week without an account, Atlas, Gemini or paid APIs. Test with Atlas unavailable. |
| P0.3 | Before real uploads, fix data isolation and reliability. | Remove public upload serving, enforce ownership on run writes, reads and downloads, resolve opaque file IDs internally, use unique artifacts and clean up temporary files. Report database readiness separately. |
| P1.1 | CSV mapping, validation, baseline setup and scenario branching. | A merchant can correct bad rows, distinguish sales from demand, reproduce their current rule or explicitly decline comparison, edit one input and export the ledger. |
| P1.2 | Repair general ML correctness before using learned models in replay. | Pass the ML checks below. Compare any learned forecast with simple baselines on identical dates. Retain the simpler method when it wins. |
| P1.3 | Save, reopen and compare immutable experiments. | Reopening reproduces the original settings and results. Changed source data creates a new version. Existing workflows still load. |
| P2 | Living Pipelines pilot with manual CSV refresh first. | Show last week's prediction versus actuals, explain variance, collect current stock and outstanding orders, then produce a draft reorder list. No automatic purchases. |
| P3 | Managed scheduling and integrations after repeat usage is demonstrated. | One read-only connector, explicit opt-in, idempotent jobs, retry limits, stale-data warnings, pause control and no duplicate reports. |

### General ML correctness checklist

- Separate target from features before fitting transforms. Fit imputation and scaling on training folds only. Reject invalid target names and prevent accidental fallback to the last column.
- Declare task type. Provide classification accuracy, macro F1, per-class results and confusion matrix. Keep R², MAE and RMSE for regression. Rank only compatible runs and preserve model node IDs when two branches use the same algorithm.
- Validate actual source and destination ports, required inputs and DAG structure on the server. Include actionable errors on the canvas. Replace silent dictionary collisions with explicit typed inputs.
- Align upload, node and runtime limits across the UI, generator and services. Install and pin XGBoost if supported or disable the node with an explanation. Enforce timeouts outside long-running model calls.
- Test Iris classification, numeric regression, missing targets, duplicate model types, artifact retrieval and an invalid graph. Verify one user's data cannot be accessed by another. Keep credentials in ignored configuration only.

## 5. Frontend direction

**Default experience:** sample or CSV → map columns → confirm current rule → replay → inspect a week → fork a scenario → save or export. Provide an advanced canvas entry for technical users.

- **Results first.** Show the two strategies, cost breakdown, fill rate and stock commitments together. Place assumptions and data quality beside the result. Use plain units and distinguish estimated outcomes from actuals.
- **Linked timeline.** Align demand, stock and orders on one time axis. Clicking a week opens a side-by-side explanation with the forecast inputs and order arithmetic. Mark the forecast cutoff and arrival date. Offer the same content in a keyboard-accessible table.
- **Scenario controls.** Pair sliders with numeric inputs. Show units, changed parameters, reset and a clear Run comparison button. Mark results stale after edits. Preserve the last valid run if a request fails.
- **Editor.** Use a searchable node library, typed handles, resizable inspector and bottom tabs for data, problems, runs and logs. Show pending, active, completed and skipped states truthfully. Add undo/redo and keyboard alternatives to dragging.
- **Visual system.** Use neutral surfaces, one action color, 14–16px body text, tabular numerals and readable labels. Replace 9px status text. Use symbols and labels alongside color, visible focus, reduced motion and WCAG AA contrast. Stack controls above charts on narrow screens.
- **Design search keywords:** `inventory replenishment simulator UX`, `rolling origin backtest visualization`, `linked brushing time series`, `scenario comparison split view`, `forecast actuals small multiples`, `decision audit trail UI`, `data provenance inspector`, `React Flow semantic zoom`, `accessible chart data table`.

## 6. Validation and commercial gates

Run discovery alongside P0. Ask 10–15 small retailers to walk through their last reorder, the spreadsheet rule they use, available data, stockout records and costs. Start with permissioned anonymized samples. Check whether their baseline can actually be reconstructed.

1. **Comprehension:** observe whether a first-time user can explain one changed order and one important assumption within five minutes without coaching.
2. **Practical value:** compare a held-out historical period, then use shadow recommendations while the merchant remains in control. Track time spent, missed demand, inventory carried and decisions changed. Avoid attributing savings to FlowML without credible evidence.
3. **Retention:** measure the share of activated projects returning with fresh data in at least three of four weekly cycles. Record whether the user reviewed, modified or rejected the recommendation and why.
4. **Commercial signal:** seek three paid pilot commitments before building extensive hosted infrastructure. Test willingness to pay for reliable refreshes, private shared history and monitoring. Keep local replay, simulation and export free.

If most merchants lack reliable demand or stock history, narrow the offer to forecast tracking and data readiness. If users cannot act on the output, investigate constraints such as minimum order quantities and cash limits before adding algorithms. Defer broad opportunity scanning, app generation, autonomous agents, GPU infrastructure and unrelated verticals.

## 7. References and handoff

- [Scikit-learn pitfalls](https://scikit-learn.org/stable/common_pitfalls.html) and [time-series cross-validation](https://otexts.com/fpp3/tscv.html) explain leakage prevention and rolling forecast origins.
- [Orange leakage question](https://github.com/biolab/orange3/issues/4240) and [group-aware time validation request](https://github.com/scikit-learn/scikit-learn/issues/14257) illustrate user confusion and validation needs. These do not prove retailer demand.
- Study [Orange](https://orangedatamining.com/), [MLflow](https://mlflow.org/), [Evidently](https://github.com/evidentlyai/evidently) and [Deepchecks](https://github.com/deepchecks/deepchecks) for existing capabilities. Benchmark the pilot against the merchant's actual spreadsheet and inventory products such as [Inventory Planner](https://www.inventory-planner.com/) and [Prediko](https://www.prediko.io/). Novelty and pricing remain hypotheses.

**First implementation review:** show the fixture ledger, the guest walkthrough, the future-data invariance check and one example where the proposed rule loses. Document changed files, commands, observed results, remaining limitations and the next milestone. Update this plan as evidence changes.

## Implementation status

- P0.1–P0.3. The guest replay, reference fixtures and private pipeline files are implemented. FastAPI is bound to loopback by the local launcher. The backend checks upload and artifact ownership and reports database readiness separately.
- P1.1. The inventory workspace accepts mapped CSVs, optional evaluation dates, confirmation of historical inbound orders or explicit arrivals, and optional baseline and cost inputs. Results include a weekly timeline, export and scenario branching.
- P1.2. The pipeline engine checks typed connections, sets aside the target before training-only preprocessing, returns task-specific metrics and bounds execution in a subprocess. The existing XGBoost node is disabled because its dependency is unavailable.
- P1.3. Browser history stores immutable results with local JSON export and import. Signed-in users can copy a run to owner-scoped account history. A restored historical result retains its original inputs and engine output.
- P2. Manual weekly refresh compares the latest actual with the forecast made from the preceding four weeks and drafts an order using current stock and inbound quantities.
- P3. A self-hosted CSV scheduler is available with opt-in, pause, freshness checks, bounded retries and weekly report deduplication. Managed rollout depends on evidence from real repeat usage and paid pilots as described above.

The verification covered both fixture outcomes, CSV validation and forecasting, scheduler retries and deduplication, classification and regression, the production build, a browser walkthrough, and owner isolation. Account history passed against a disposable MongoDB instance. The configured Atlas host remains unavailable in the running workspace.

### Workspace continuation

The preview now selects persistent loopback MongoDB explicitly because runtime DNS and TCP checks could not reach Atlas. A named Compose volume stores preview accounts, workflows, and run history. Atlas settings are retained for environments that can reach them.

The editor includes keyboard-accessible node creation and undo/redo, and the CSV workspace has a keyboard-accessible ledger linked to the timeline. The optional Compose scheduler manages the local read-only CSV connector and its persistent reports. A hosted rollout and commercial validation still depend on real user adoption.

### Laptop release

The app profile in Docker Compose builds and runs the browser UI, Express API, Python engine and MongoDB together. The scheduler remains an optional profile. The inventory workspace includes a downloadable starter CSV so a first run can begin with known headers and complete weekly observations. [Laptop setup](README.md#run-the-complete-app-on-your-laptop)

The release scope includes the self-hosted connector. Hosted adoption, paid pilots and capacity-driven changes for multi-SKU workloads remain separate from this release.

### Batch replay

The batch screen processes up to 25 SKUs with per-SKU ledgers, progress and cancellation of remaining requests. The Python engine caches the four-week numeric forecast window separately from policy and cost settings so unchanged inputs can be reused. Batch runs are coordinated by the browser and require the tab to stay open. The self-hosted scheduler handles unattended CSV refreshes independently.

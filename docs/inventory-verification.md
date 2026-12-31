# Inventory development verification

## Decisions

- **One simulation engine.** The Inventory Replay graph node and dedicated workspace call the same evaluator. Promotion attaches an owner-scoped raw CSV upload and preserves the scenario, including dated forecasts. Weekly draft reviews remain separate from historical evaluation.
- **Append-only saves.** Each weekly review has a unique revision ID and a SKU, quantity kind and week scope. Existing browser records remain readable. Account run history and browser review history are independent. A user can remove individual browser revisions.
- **Time boundaries.** Demand rows must represent completed Monday–Sunday UTC weeks. An external forecast issue date must precede the target Monday. Duplicate eligible issue dates are rejected. Exact decimal forecasts are used in order calculations. Orders scheduled for one arrival week accumulate. Weekly review selects a revision from before the observed week for forecast evaluation and excludes retrospective revisions.
- **Bounded batch work.** Up to four SKU requests run in parallel. Cancellation aborts outstanding HTTP requests, stops the queue and keeps rows already received. The Python engine may finish an already-running bounded computation after the connection closes. The browser coordinates this workflow, so it ends when the tab closes. Unattended CSV refresh remains the self-hosted scheduler's job.
- **Supplier limits.** Pack sizes, minimum purchases and maximum purchases apply to operational drafts. Historical comparisons retain their original unconstrained policy. The interface shows both the unconstrained and adjusted quantities.

## Results in Codex Cloud

| Layer | Command or check | Result |
|---|---|---|
| ML engine | `cd ml-engine && python -m unittest discover -v` | 16 passed. Includes Iris, regression, scheduler policies, strict issue dates, completed-week cutoff, additive inbound deliveries, and graph/workspace parity. |
| Frontend logic | `cd frontend && node --test test/*.test.mjs` | 4 passed. Quantity validation, supplier limits, revision selection, parallelism and cancellation. |
| Backend through FastAPI and MongoDB | `node --test scripts/inventory-api-check.mjs` | 3 passed. Covers API health, dated forecasts, validation, batch splitting, account replay immutability, private upload, cross-account denial and graph replay. |
| Chromium end to end | `node --test scripts/inventory-browser-check.mjs` | 3 passed. Sign-in, invalid pack override, two revisions across reload, export, graph promotion and execution, batch results, and cancellation. The cancellation check deliberately stalls selected requests with Playwright to make timing repeatable. |
| Production frontend | `cd frontend && npm run build` | Passed. Vite continues to warn about a JavaScript chunk over 500 kB. |

An intermediate ML check compared a Python date with its JSON representation. The expectation now compares the serialized API boundary. The first browser walkthrough exposed stale-state detection for forecast files with trailing newlines. Normalizing the comparison fixed the disabled save action and the subsequent walkthrough passed.

## Reproduce locally

Start MongoDB and choose a disposable database. Use the repository's documented dependencies and start the ML engine and backend in separate terminals. For example:

```bash
# From ml-engine/
python -m uvicorn main:app --host 127.0.0.1 --port 5101

# From backend/, with a disposable DB and a test-only JWT secret
PORT=5100 MONGODB_URI=mongodb://127.0.0.1:27017/flowml_test ML_ENGINE_URL=http://127.0.0.1:5101 JWT_SECRET=test-only-local node server.js

# From frontend/
FLOWML_API_PROXY=http://127.0.0.1:5100 npm run dev -- --host 127.0.0.1 --port 3100 --strictPort
```

Run the scripts from the repository root. The browser script needs Playwright and Chromium. Set `FLOWML_PLAYWRIGHT` to an installed module path if it is outside the normal Node resolution paths, and `FLOWML_CHROMIUM` to a Chromium executable when using a system browser. The scripts create accounts and runs. Run them only against a disposable database.

The Cloud checks used a temporary database on the existing loopback MongoDB instance after an additional Docker container hit the storage limit. Atlas configuration and the preview database stayed separate. Live Atlas, Windows, and the full Compose image build were outside this verification. Imported forecast provenance relies on the issue dates the source supplies. FlowML can validate date ordering, while the source provider remains responsible for how it trained and issued the forecasts.

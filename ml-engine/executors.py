"""
FlowML – Node Executors
Individual executor functions for each ML pipeline node type.
MVP set: csv_upload, remove_nulls, train_test_split, linear_regression, accuracy
"""

import os
import io
from pathlib import Path
import pandas as pd
import numpy as np
from sklearn.model_selection import train_test_split
from sklearn.linear_model import LinearRegression
from sklearn.ensemble import RandomForestRegressor, RandomForestClassifier
from sklearn.base import is_classifier
from sklearn.metrics import (accuracy_score, classification_report, confusion_matrix, f1_score,
                             r2_score, mean_squared_error, mean_absolute_error)
from sklearn.datasets import load_iris, fetch_california_housing





# ─── Input Nodes ──────────────────────────────────────────────────────────────

def execute_csv_upload(inputs, config, uploaded_files=None, run_id=None):
    """Load a CSV file that was uploaded by the user."""
    file_id = config.get("fileId", "")

    if uploaded_files and file_id in uploaded_files:
        file_path = uploaded_files[file_id]
        if not os.path.exists(file_path):
            raise FileNotFoundError(f"Uploaded file not found: {file_path}")
        df = pd.read_csv(file_path)
        raw_csv = Path(file_path).read_text(encoding="utf-8-sig") if os.path.getsize(file_path) <= 250000 else None
    elif "csv_content" in config:
        raw_csv = config["csv_content"]
        df = pd.read_csv(io.StringIO(raw_csv))
    else:
        raise ValueError(f"No file uploaded or CSV content provided. please upload a dataset first. node_id='{run_id}'")

    # Enforce row limit
    max_rows = 10000
    if len(df) > max_rows:
        df = df.head(max_rows)

    return {
        "dataframe": df,
        "raw_csv": raw_csv,
        "shape": list(df.shape),
        "columns": list(df.columns),
        "dtypes": {col: str(dtype) for col, dtype in df.dtypes.items()},
        "preview": df.head(5).to_dict(orient="records")
    }


def execute_sample_dataset(inputs, config, uploaded_files=None, run_id=None):
    """Load a built-in sample dataset (iris or housing)."""
    dataset_name = config.get("dataset_name", "iris")

    if dataset_name == "iris":
        data = load_iris(as_frame=True)
        df = data.frame
        problem_type = "classification"
    elif dataset_name == "housing":
        data = fetch_california_housing(as_frame=True)
        df = data.frame
        problem_type = "regression"
    else:
        raise ValueError(f"Unsupported sample dataset: '{dataset_name}'. Supported: iris, housing")

    return {
        "dataframe": df,
        "shape": list(df.shape),
        "columns": list(df.columns),
        "dtypes": {col: str(dtype) for col, dtype in df.dtypes.items()},
        "preview": df.head(5).to_dict(orient="records"),
        "problem_type": problem_type,
        "default_target": "target" if dataset_name == "iris" else "MedHouseVal",
        "dataset_name": dataset_name
    }


# ─── Data Preparation Nodes ──────────────────────────────────────────────────

def execute_remove_nulls(inputs, config, uploaded_files=None, run_id=None):
    """Remove or fill null values in the dataframe."""
    df = inputs.get("dataframe")
    if df is None:
        raise ValueError("No dataframe input received")

    df = df.copy()
    strategy = config.get("strategy", "drop_rows")
    if strategy not in {"drop_rows", "fill_mean", "fill_median", "fill_zero"}:
        raise ValueError("Select a supported missing-data strategy")
    return {
        "dataframe": df,
        "preprocess": [*inputs.get("preprocess", []), strategy],
        "problem_type": inputs.get("problem_type"),
        "default_target": inputs.get("default_target"),
    }


def execute_min_max_scaler(inputs, config, uploaded_files=None, run_id=None):
    """Record scaling for fitting after the split."""
    return {
        "dataframe": inputs["dataframe"],
        "preprocess": [*inputs.get("preprocess", []), "scale"],
        "problem_type": inputs.get("problem_type"),
        "default_target": inputs.get("default_target"),
    }


def execute_train_test_split(inputs, config, uploaded_files=None, run_id=None):
    """Split dataframe into train and test sets."""
    df = inputs.get("dataframe")
    if df is None:
        raise ValueError("No dataframe input received")

    target_column = config.get("target_column") or inputs.get("default_target")
    if target_column not in df.columns:
        raise ValueError("Select a valid target column in the Data Splitter.")
    df = df.dropna(subset=[target_column])

    test_size = float(config.get("test_size", 0.2))
    random_state = int(config.get("random_state", 42))

    # Separate features and target
    X = df.drop(columns=[target_column])
    y = df[target_column]

    # Only keep numeric features for base demo
    X_numeric = X.select_dtypes(include=[np.number])
    if X_numeric.empty:
        raise ValueError("No numeric features found for model training")

    X_train, X_test, y_train, y_test = train_test_split(
        X_numeric, y, test_size=test_size, random_state=random_state
    )

    from sklearn.preprocessing import MinMaxScaler
    for operation in inputs.get("preprocess", []):
        if operation == "drop_rows":
            X_train, X_test = X_train.dropna(), X_test.dropna()
            y_train, y_test = y_train.loc[X_train.index], y_test.loc[X_test.index]
        elif operation == "scale":
            scaler = MinMaxScaler()
            X_train = pd.DataFrame(scaler.fit_transform(X_train), index=X_train.index, columns=X_train.columns)
            X_test = pd.DataFrame(scaler.transform(X_test), index=X_test.index, columns=X_test.columns)
        else:
            fill = {"fill_mean": X_train.mean, "fill_median": X_train.median}.get(operation)
            values = fill() if fill else 0
            X_train, X_test = X_train.fillna(values), X_test.fillna(values)

    problem_type = config.get("problem_type") or inputs.get("problem_type")
    if problem_type not in (None, "classification", "regression"):
        raise ValueError("Select classification or regression.")
    if X_train.empty or X_test.empty:
        raise ValueError("Preprocessing left an empty training or test partition.")

    return {
        "train_data": {"X": X_train, "y": y_train, "problem_type": problem_type},
        "test_data": {"X": X_test, "y": y_test},
        "target_column": target_column,
        "feature_columns": list(X_numeric.columns),
        "train_size": len(X_train),
        "test_size": len(X_test)
    }


# ─── Model Nodes ─────────────────────────────────────────────────────────────

def execute_linear_regression(inputs, config, uploaded_files=None, run_id=None):
    """Train a Linear Regression model."""
    import joblib
    train_data = inputs.get("train_data")
    if train_data is None:
        raise ValueError("No training data input received")

    X_train = train_data["X"]
    y_train = train_data["y"]

    # Convert target to numeric if needed
    if y_train.dtype == object:
        raise ValueError("Linear Regression requires a numeric target column.")

    if train_data.get("problem_type") == "classification":
        raise ValueError("Use a classifier such as Random Forest for a classification target.")
    model = LinearRegression()
    model.fit(X_train, y_train)

    # Save model
    model_saved = False
    if run_id:
        models_dir = os.path.join(os.path.dirname(__file__), "temp_models")
        os.makedirs(models_dir, exist_ok=True)
        model_path = os.path.join(models_dir, f"{run_id}_model.pkl")
        joblib.dump(model, model_path)
        model_saved = True

    feature_importance = {
        col: round(float(coef), 4)
        for col, coef in zip(X_train.columns, model.coef_)
    }

    return {
        "model": model,
        "model_type": "linear_regression",
        "feature_importance": feature_importance,
        "intercept": round(float(model.intercept_), 4),
        "feature_columns": list(X_train.columns),
        "model_saved": model_saved
    }


def execute_xgboost(inputs, config, uploaded_files=None, run_id=None):
    """Train an XGBoost regression model."""
    import joblib
    from xgboost import XGBRegressor
    train_data = inputs.get("train_data")
    if train_data is None:
        raise ValueError("No training data input received")

    X_train = train_data["X"]
    y_train = train_data["y"]

    n_estimators = int(config.get("n_estimators", 100))
    learning_rate = float(config.get("learning_rate", 0.1))
    max_depth = int(config.get("max_depth", 6))

    model = XGBRegressor(
        n_estimators=n_estimators,
        learning_rate=learning_rate,
        max_depth=max_depth,
        random_state=42
    )
    model.fit(X_train, y_train)

    model_saved = False
    if run_id:
        models_dir = os.path.join(os.path.dirname(__file__), "temp_models")
        os.makedirs(models_dir, exist_ok=True)
        model_path = os.path.join(models_dir, f"{run_id}_model.pkl")
        joblib.dump(model, model_path)
        model_saved = True

    # Get feature importance from XGBoost
    importances = model.feature_importances_
    feature_importance = {
        col: round(float(imp), 4)
        for col, imp in zip(X_train.columns, importances)
    }

    return {
        "model": model,
        "model_type": "xgboost",
        "feature_importance": feature_importance,
        "feature_columns": list(X_train.columns),
        "model_saved": model_saved
    }


def execute_random_forest(inputs, config, uploaded_files=None, run_id=None):
    """Train a Random Forest model (supports both regression and classification)."""
    import joblib
    train_data = inputs.get("train_data")
    if train_data is None:
        raise ValueError("No training data input received. Ensure a train_test_split node is connected.")

    X_train = train_data.get("X")
    y_train = train_data.get("y")

    if X_train is None or y_train is None:
        raise ValueError("X_train or y_train missing from training data. Check train_test_split output.")

    # ── Detect problem type: regression vs classification ──
    # If target is object/bool or integer with few unique values → classification
    # If target is float/continuous numeric → regression
    if train_data.get("problem_type"):
        problem_type = train_data["problem_type"]
    elif y_train.dtype == object or y_train.dtype == bool:
        problem_type = "classification"
    elif pd.api.types.is_integer_dtype(y_train) and y_train.nunique() <= 20:
        problem_type = "classification"
    elif pd.api.types.is_float_dtype(y_train):
        problem_type = "regression"
    else:
        # Fallback: treat as regression for numeric, raise for unknown
        if pd.api.types.is_numeric_dtype(y_train):
            problem_type = "regression"
        else:
            raise ValueError(
                f"Cannot determine problem type for target dtype '{y_train.dtype}'. "
                "Expected numeric (regression) or categorical (classification) target."
            )

    # ── Hyperparameters from config ──
    n_estimators = int(config.get("n_estimators", 100))
    max_depth_raw = config.get("max_depth", None)
    max_depth = int(max_depth_raw) if max_depth_raw is not None and max_depth_raw != "" else None
    random_state = int(config.get("random_state", 42))

    # ── Initialize and train ──
    if problem_type == "classification":
        model = RandomForestClassifier(
            n_estimators=n_estimators,
            max_depth=max_depth,
            random_state=random_state
        )
    else:
        model = RandomForestRegressor(
            n_estimators=n_estimators,
            max_depth=max_depth,
            random_state=random_state
        )

    model.fit(X_train, y_train)

    # ── Save model artifact ──
    model_saved = False
    if run_id:
        models_dir = os.path.join(os.path.dirname(__file__), "temp_models")
        os.makedirs(models_dir, exist_ok=True)
        model_path = os.path.join(models_dir, f"{run_id}_model.pkl")
        joblib.dump(model, model_path)
        model_saved = True

    # ── Feature importance ──
    importances = model.feature_importances_
    feature_importance = {
        col: round(float(imp), 4)
        for col, imp in zip(X_train.columns, importances)
    }

    return {
        "model": model,
        "model_type": "random_forest",
        "problem_type": problem_type,
        "feature_importance": feature_importance,
        "feature_columns": list(X_train.columns),
        "n_estimators": n_estimators,
        "max_depth": max_depth,
        "model_saved": model_saved
    }


# ─── Evaluation Nodes ────────────────────────────────────────────────────────

def execute_accuracy(inputs, config, uploaded_files=None, run_id=None):
    """Evaluate using metrics appropriate to the fitted estimator."""
    model, test = inputs.get("model"), inputs.get("test_data")
    if model is None or test is None:
        raise ValueError("Connect a model and the test partition.")
    actual = test["y"]
    predicted = model.predict(test["X"])
    metrics = {"test_samples": len(actual), "model_type": inputs.get("model_type", "unknown")}
    if is_classifier(model):
        labels = list(model.classes_)
        labels.extend(value for value in actual.unique() if value not in labels)
        metrics.update(
            problem_type="classification",
            accuracy=float(accuracy_score(actual, predicted)),
            macro_f1=float(f1_score(actual, predicted, labels=labels, average="macro", zero_division=0)),
            class_labels=[str(value) for value in labels],
            confusion_matrix=confusion_matrix(actual, predicted, labels=labels).tolist(),
            per_class=classification_report(actual, predicted, labels=labels, output_dict=True, zero_division=0),
        )
    else:
        metrics.update(
            problem_type="regression",
            r2_score=float(r2_score(actual, predicted)) if len(actual) > 1 else None,
            rmse=float(np.sqrt(mean_squared_error(actual, predicted))),
            mae=float(mean_absolute_error(actual, predicted)),
        )
    chart = {
        "predictions": [
            {"index": i, "actual": float(a) if metrics["problem_type"] == "regression" else str(a),
             "predicted": float(p) if metrics["problem_type"] == "regression" else str(p)}
            for i, (a, p) in enumerate(zip(actual.iloc[:50], predicted[:50]))
        ],
        "feature_importance": [
            {"feature": key, "importance": abs(value)}
            for key, value in inputs.get("feature_importance", {}).items()
        ],
    }
    return {"metrics": metrics, "chart_data": chart}


# ─── Comparison Node ─────────────────────────────────────────────────────────

def execute_model_comparison(inputs, config, uploaded_files=None, run_id=None):
    """Compare metrics from multiple evaluation nodes and determine best model."""
    problem_type = config.get("problem_type", "regression")

    model_metrics = inputs.get("model_metrics", {})
    comparison_metric = "macro_f1" if problem_type == "classification" else "r2_score"
    if not model_metrics or any(
        metrics.get("problem_type") != problem_type or metrics.get(comparison_metric) is None
        for metrics in model_metrics.values()
    ):
        raise ValueError("Connect evaluated models with matching tasks and a defined comparison metric.")
    rankings = [
        {**metrics, "model": metrics["model_type"], "evaluation_node": node_id,
         "score": metrics[comparison_metric]}
        for node_id, metrics in model_metrics.items()
    ]
    rankings.sort(key=lambda row: row["score"], reverse=True)
    best_model, best_score = rankings[0]["model"], rankings[0]["score"]
    for index, row in enumerate(rankings, start=1):
        row.update(rank=index, is_best=index == 1)

    comparison_result = {
        "best_model": best_model,
        "best_score": best_score,
        "comparison_metric": comparison_metric,
        "problem_type": problem_type,
        "rankings": rankings,
        "total_models": len(rankings)
    }

    return {
        "metrics": {
            "best_model": best_model,
            "best_score": best_score,
            "comparison_metric": comparison_metric,
            "model_type": "comparison",
            "total_models": len(rankings)
        },
        "comparison_result": comparison_result,
        "chart_data": {
            "model_comparison": rankings
        }
    }


# ─── Executor Registry ───────────────────────────────────────────────────────

def execute_inventory_replay(inputs, config, uploaded_files=None, run_id=None):
    """Execute the same point-in-time replay exposed by the inventory workspace."""
    from fastapi import HTTPException
    from replay.api import CsvRequest, run_csv

    if inputs.get("preprocess"):
        raise ValueError("Connect raw weekly data directly to Inventory Replay.")
    dataframe = inputs["dataframe"]
    if len(dataframe) > 260:
        raise ValueError("Inventory Replay accepts up to 260 weeks.")
    request = CsvRequest(
        schema_version=1,
        csv=inputs.get("raw_csv") or dataframe.to_csv(index=False),
        columns={
            "week": config.get("week_column") or "week_start",
            "sku": config.get("sku_column") or "sku",
            "quantity": config.get("quantity_column") or "demand_units",
        },
        quantity_kind=config.get("quantity_kind") or "demand",
        confirm_no_inbound=config.get("confirm_no_inbound", True),
        initial_inbound=config.get("initial_inbound", []),
        forecast_csv=config.get("forecast_csv"),
        evaluation_start=config.get("evaluation_start"),
        evaluation_end=config.get("evaluation_end"),
        holding_cost=config.get("holding_cost"),
        shortage_cost=config.get("shortage_cost"),
        initial_stock=config.get("initial_stock", 3),
        baseline_target=config.get("baseline_target", 3),
        lead_time=config.get("lead_time", 1),
        safety_stock=config.get("safety_stock", 0),
    )
    try:
        result = run_csv(request)
    except HTTPException as error:
        raise ValueError(error.detail[0]["msg"]) from error
    from fastapi.encoders import jsonable_encoder
    return {"inventory_result": jsonable_encoder(result)}


EXECUTORS = {
    "inventory_replay": execute_inventory_replay,
    "csv_upload": execute_csv_upload,
    "sample_dataset": execute_sample_dataset,
    "remove_nulls": execute_remove_nulls,
    "min_max_scaler": execute_min_max_scaler,
    "train_test_split": execute_train_test_split,
    "linear_regression": execute_linear_regression,
    "random_forest": execute_random_forest,
    "accuracy": execute_accuracy,
    "model_comparison": execute_model_comparison,
}

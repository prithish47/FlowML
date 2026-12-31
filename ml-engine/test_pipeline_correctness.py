import unittest

import pandas as pd
from executors import EXECUTORS, execute_train_test_split
from pipeline_runner import run_pipeline


def node(node_id, kind, **config):
    return {"id": node_id, "data": {"nodeType": kind, "config": config}}


def edge(source, target, port):
    return {"source": source, "target": target, "sourceHandle": port, "targetHandle": port}


class PipelineCorrectnessTests(unittest.TestCase):
    def test_two_iris_models_keep_separate_classification_metrics(self):
        nodes = [node("data", "sample_dataset"), node("split", "train_test_split")]
        edges = [edge("data", "split", "dataframe")]
        for i in ("a", "b"):
            nodes.extend([node("model-" + i, "random_forest", n_estimators=3), node("eval-" + i, "accuracy")])
            edges.extend([
                edge("split", "model-" + i, "train_data"),
                edge("split", "eval-" + i, "test_data"),
                edge("model-" + i, "eval-" + i, "model"),
                edge("eval-" + i, "compare", "metrics"),
            ])
        nodes.append(node("compare", "model_comparison", problem_type="classification"))
        result = run_pipeline(nodes, edges, EXECUTORS)
        self.assertTrue(result["success"], result.get("error"))
        self.assertEqual(result["results"]["compare_comparison"]["total_models"], 2)
        metrics = result["results"]["eval-a"]
        self.assertIn("macro_f1", metrics)
        self.assertNotIn("r2_score", metrics)
        self.assertEqual(sum(map(sum, metrics["confusion_matrix"])), metrics["test_samples"])

    def test_regression_and_invalid_port(self):
        csv = "x,y\n" + "\n".join(f"{x},{2*x+1}" for x in range(20))
        nodes = [
            node("data", "csv_upload", csv_content=csv), node("split", "train_test_split", target_column="y"),
            node("model", "linear_regression"), node("eval", "accuracy"),
        ]
        edges = [edge("data", "split", "dataframe"), edge("split", "model", "train_data"),
                 edge("split", "eval", "test_data"), edge("model", "eval", "model")]
        result = run_pipeline(nodes, edges, EXECUTORS)
        self.assertTrue(result["success"], result.get("error"))
        self.assertAlmostEqual(result["results"]["eval"]["r2_score"], 1)
        edges[0]["sourceHandle"] = "model"
        self.assertIn("Invalid connection", run_pipeline(nodes, edges, EXECUTORS)["error"])

    def test_scaler_uses_training_rows_and_leaves_target_alone(self):
        dataframe = pd.DataFrame({"x": list(range(10)), "y": list(range(10, 20))})
        inputs = {"dataframe": dataframe, "preprocess": ["scale"]}
        with self.assertRaisesRegex(ValueError, "valid target"):
            execute_train_test_split(inputs, {"target_column": "missing"})
        split = execute_train_test_split(inputs, {"target_column": "y", "random_state": 1})
        self.assertEqual(split["train_data"]["X"].max().iloc[0], 1)
        self.assertTrue((split["train_data"]["y"] >= 10).all())
        self.assertGreater(split["test_data"]["X"].max().iloc[0], 1)

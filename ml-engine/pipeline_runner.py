"""
FlowML – Pipeline Runner
Handles DAG validation, topological sorting, and sequential node execution.
"""

import time
import json
from pathlib import Path
from uuid import uuid4
from collections import deque


NODE_TYPES = json.loads(
    (Path(__file__).resolve().parent.parent / "shared/pipeline_schema.json").read_text()
)["nodeTypes"]

COMPANION_FIELDS = {
    "dataframe": ("preprocess", "problem_type", "default_target", "raw_csv"),
    "model": ("model_type", "feature_importance"),
}


def get_node_type(node):
    return node.get("data", {}).get("nodeType", node.get("type"))


def typed_connections(nodes, edges):
    definitions = {}
    for node in nodes:
        kind = get_node_type(node)
        if kind not in NODE_TYPES:
            raise ValueError(f"Unsupported node {kind}. Replace it with a supported node.")
        definitions[node["id"]] = NODE_TYPES[kind]
    if len(definitions) != len(nodes):
        raise ValueError("Node IDs must be unique.")

    connections = {node["id"]: {} for node in nodes}
    for edge in edges:
        source, target = edge["source"], edge["target"]
        if source not in definitions or target not in definitions:
            raise ValueError("A connection references a missing node.")
        compatible = set(definitions[source]["outputs"]) & set(definitions[target]["inputs"])
        source_port, target_port = edge.get("sourceHandle"), edge.get("targetHandle")
        if source_port in (None, "val") and target_port in (None, "val") and len(compatible) == 1:
            source_port = target_port = next(iter(compatible))
        if source_port != target_port or source_port not in compatible:
            raise ValueError(f"Invalid connection from {source} to {target}. Connect matching ports.")
        parents = connections[target].setdefault(target_port, [])
        if source in parents or (parents and target_port != "metrics"):
            raise ValueError(f"Duplicate input to {target} at {target_port}.")
        parents.append(source)
    for target, definition in definitions.items():
        missing = set(definition["inputs"]) - connections[target].keys()
        if missing:
            raise ValueError(f"Connect the required inputs for {target}: {', '.join(sorted(missing))}.")
    return connections


def validate_dag(nodes, edges):
    """Validate that the graph has no cycles (is a valid DAG)."""
    adj = {}
    in_degree = {}

    for node in nodes:
        node_id = node["id"]
        adj[node_id] = []
        in_degree[node_id] = 0

    for edge in edges:
        source = edge["source"]
        target = edge["target"]
        if source not in adj:
            adj[source] = []
        adj[source].append(target)
        in_degree[target] = in_degree.get(target, 0) + 1

    queue = deque([n for n in in_degree if in_degree[n] == 0])
    visited = 0

    while queue:
        current = queue.popleft()
        visited += 1
        for neighbor in adj.get(current, []):
            in_degree[neighbor] -= 1
            if in_degree[neighbor] == 0:
                queue.append(neighbor)

    if visited != len(nodes):
        return False, "Cycle detected in pipeline graph"
    return True, None


def topological_sort(nodes, edges):
    """Return nodes in topological execution order."""
    adj = {}
    in_degree = {}

    for node in nodes:
        node_id = node["id"]
        adj[node_id] = []
        in_degree[node_id] = 0

    for edge in edges:
        source = edge["source"]
        target = edge["target"]
        adj[source].append(target)
        in_degree[target] = in_degree.get(target, 0) + 1

    queue = deque([n for n in in_degree if in_degree[n] == 0])
    order = []

    while queue:
        current = queue.popleft()
        order.append(current)
        for neighbor in adj[current]:
            in_degree[neighbor] -= 1
            if in_degree[neighbor] == 0:
                queue.append(neighbor)

    return order


def run_pipeline(nodes, edges, executors, uploaded_files=None, timeout=30, owner=None):
    """
    Execute the pipeline:
    1. Validate DAG
    2. Topological sort
    3. Execute each node in order
    4. Track states and collect results
    """
    is_valid, error = validate_dag(nodes, edges)
    if is_valid:
        try:
            connections = typed_connections(nodes, edges)
        except ValueError as exc:
            error = str(exc)
    if error:
        return {
            "success": False, "error": error, "node_states": {},
            "logs": [{"level": "error", "message": error, "timestamp": time.time()}],
            "results": {},
        }
    execution_order = topological_sort(nodes, edges)
    node_map = {node["id"]: node for node in nodes}

    run_id = uuid4().hex
    node_states = {n["id"]: "idle" for n in nodes}
    node_outputs = {}
    logs = []
    results = {}
    start_time = time.time()
    
    # Track if a model was generated
    model_file_id = None

    logs.append({
        "level": "info",
        "message": f"Pipeline execution started (ID: {run_id}). {len(nodes)} nodes to execute.",
        "timestamp": time.time()
    })

    for index, node_id in enumerate(execution_order):
        # ... exists ...
        elapsed = time.time() - start_time
        if elapsed > timeout:
            # ... exists ...
            return {
                "success": False,
                "error": "Execution timeout exceeded",
                "node_states": node_states,
                "logs": logs,
                "results": results
            }

        node = node_map[node_id]
        node_type = node.get("data", {}).get("nodeType", node.get("type", "unknown"))
        config = node.get("data", {}).get("config", {})

        inputs = {}
        for port, parents in connections[node_id].items():
            if port == "metrics":
                inputs["model_metrics"] = {parent: node_outputs[parent][port] for parent in parents}
            else:
                parent_output = node_outputs[parents[0]]
                inputs[port] = parent_output[port]
                for field in COMPANION_FIELDS.get(port, ()):
                    if field in parent_output:
                        inputs[field] = parent_output[field]

        node_states[node_id] = "running"
        logs.append({
            "level": "info",
            "message": f"Executing node '{node.get('data', {}).get('label', node_id)}' ({node_type})",
            "timestamp": time.time()
        })

        try:
            executor_fn = executors.get(node_type)
            if executor_fn is None:
                raise ValueError(f"No executor found for node type: {node_type}")

            # Pass run_id to executors so they can save persistent artifacts
            artifact_id = f"{owner}_{run_id}_{index}" if owner else None
            output = executor_fn(inputs, config, uploaded_files, run_id=artifact_id)
            node_outputs[node_id] = output
            node_states[node_id] = "success"

            # Check if this executor produced a downloadable model
            if output.get("model_saved"):
                model_file_id = artifact_id

            # Collect metrics/results from evaluation nodes
            if "inventory_result" in output:
                results[f"{node_id}_inventory"] = output["inventory_result"]
            if "metrics" in output:
                results[node_id] = output["metrics"]
            if "chart_data" in output:
                results[f"{node_id}_chart"] = output["chart_data"]
            if "comparison_result" in output:
                results[f"{node_id}_comparison"] = output["comparison_result"]

            logs.append({
                "level": "success",
                "message": f"Node '{node.get('data', {}).get('label', node_id)}' completed successfully",
                "timestamp": time.time()
            })

        except Exception as e:
            node_states[node_id] = "failed"
            logs.append({
                "level": "error",
                "message": f"Node '{node.get('data', {}).get('label', node_id)}' failed: {str(e)}",
                "timestamp": time.time()
            })
            return {
                "success": False,
                "error": str(e),
                "node_states": node_states,
                "logs": logs,
                "results": results
            }

    total_time = round(time.time() - start_time, 2)
    logs.append({
        "level": "success",
        "message": f"Pipeline execution completed in {total_time}s",
        "timestamp": time.time()
    })

    return {
        "success": True,
        "error": None,
        "node_states": node_states,
        "logs": logs,
        "results": results,
        "execution_time": total_time,
        "model_download_available": model_file_id is not None,
        "run_id": run_id,
        "model_file_id": model_file_id
    }

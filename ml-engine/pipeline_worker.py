"""Run one isolated pipeline request received from the local engine."""
import json
import sys

from executors import EXECUTORS
from pipeline_runner import run_pipeline


if __name__ == "__main__":
    request = json.load(sys.stdin)
    result = run_pipeline(**request, executors=EXECUTORS)
    json.dump(result, sys.stdout, allow_nan=False)

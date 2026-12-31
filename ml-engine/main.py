"""
FlowML – ML Engine (FastAPI)
Main entry point for the Python ML microservice.
Receives pipeline definitions, executes them, and returns results.
"""

import os
import json
import re
import asyncio
import sys
import time
from pathlib import Path
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from typing import List, Dict, Any, Optional

from replay.api import router as replay_router

app = FastAPI(
    title="FlowML ML Engine",
    description="Python microservice for executing ML pipelines",
    version="1.0.0"
)

app.include_router(replay_router)

WORKERS = asyncio.Semaphore(2)
MODEL_DIR = Path(__file__).resolve().parent / "temp_models"
MODEL_TTL = 7 * 24 * 60 * 60

# CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ─── Models ──────────────────────────────────────────────────────────────────

class NodeData(BaseModel):
    id: str
    type: Optional[str] = "custom"
    data: Dict[str, Any] = {}
    position: Optional[Dict[str, float]] = None

class EdgeData(BaseModel):
    id: str
    source: str
    target: str
    sourceHandle: Optional[str] = None
    targetHandle: Optional[str] = None

class PipelineRequest(BaseModel):
    nodes: List[NodeData]
    edges: List[EdgeData]
    file_ids: List[str] = []
    owner: Optional[str] = None


# ─── Routes ──────────────────────────────────────────────────────────────────

@app.get("/health")
def health_check():
    return {"status": "ok", "service": "flowml-ml-engine", "version": "1.0.0"}


@app.post("/execute-pipeline")
async def execute_pipeline(request: PipelineRequest):
    """Execute a complete ML pipeline."""
    nodes = [n.dict() for n in request.nodes]
    edges = [e.dict() for e in request.edges]

    if request.owner is not None and not re.fullmatch(r"[a-f0-9]{24}", request.owner):
        raise HTTPException(status_code=422, detail="Invalid owner")
    files = {}
    uploads_root = Path(__file__).resolve().parent.parent / "backend/uploads/private"
    for file_id in request.file_ids:
        if not request.owner or not re.fullmatch(r"[a-f0-9-]{36}", file_id):
            raise HTTPException(status_code=422, detail="Invalid uploaded file ID")
        candidate = uploads_root / request.owner / file_id
        try:
            if candidate.is_symlink() or not candidate.is_file() or time.time() - candidate.stat().st_mtime > MODEL_TTL:
                raise HTTPException(status_code=404, detail="Uploaded CSV is missing or expired")
        except FileNotFoundError as error:
            raise HTTPException(status_code=404, detail="Uploaded CSV is missing") from error
        files[file_id] = str(candidate)

    # Validate node count (free tier: max 10)
    if len(nodes) > 10:
        raise HTTPException(
            status_code=400,
            detail=f"Free plan allows max 10 nodes. You have {len(nodes)}."
        )

    if not nodes or len(edges) > 100:
        raise HTTPException(status_code=422, detail="Provide 1–10 nodes and at most 100 edges.")
    payload = json.dumps({
        "nodes": nodes, "edges": edges, "uploaded_files": files, "owner": request.owner,
    }).encode()
    try:
        await asyncio.wait_for(WORKERS.acquire(), timeout=1)
    except TimeoutError as error:
        raise HTTPException(status_code=503, detail="Workers are busy. Try again shortly.") from error
    try:
        if MODEL_DIR.is_dir():
            for model in MODEL_DIR.glob("*_model.pkl"):
                try:
                    if time.time() - model.stat().st_mtime > MODEL_TTL:
                        model.unlink()
                except FileNotFoundError:
                    pass
        worker = await asyncio.create_subprocess_exec(
            sys.executable, "-m", "pipeline_worker", cwd=Path(__file__).resolve().parent,
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
        )
        try:
            stdout, _ = await asyncio.wait_for(worker.communicate(payload), timeout=30)
        except TimeoutError as error:
            raise HTTPException(status_code=504, detail="Execution exceeded 30 seconds.") from error
        finally:
            if worker.returncode is None:
                try:
                    worker.kill()
                except ProcessLookupError:
                    pass
                await worker.wait()
        if worker.returncode != 0:
            raise HTTPException(status_code=500, detail="The pipeline worker failed.")
        return json.loads(stdout)
    finally:
        WORKERS.release()


@app.get("/download-model/{model_file_id}")
async def download_model(model_file_id: str):
    """Retrieve a trained model file."""
    if not re.fullmatch(r"[a-f0-9]{24}_[a-f0-9]{32}_[0-9]+", model_file_id):
        raise HTTPException(status_code=404, detail="Model file not found")
    file_path = MODEL_DIR / f"{model_file_id}_model.pkl"

    if not file_path.is_file() or time.time() - file_path.stat().st_mtime > MODEL_TTL:
        raise HTTPException(status_code=404, detail="Model file not found")

    return FileResponse(
        path=file_path,
        filename=f"trained_model_{model_file_id}.pkl",
        media_type='application/octet-stream'
    )


@app.get("/schema")
def get_schema():
    """Return the shared pipeline schema."""
    schema_path = os.path.join(os.path.dirname(__file__), "..", "shared", "pipeline_schema.json")
    if os.path.exists(schema_path):
        with open(schema_path, "r") as f:
            return json.load(f)
    return {"error": "Schema file not found"}


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="127.0.0.1", port=5001)

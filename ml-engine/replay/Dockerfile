FROM python:3.12-slim
WORKDIR /app/ml-engine
RUN --mount=type=secret,id=flowml-build-ca \
    if [ -s /run/secrets/flowml-build-ca ]; then export PIP_CERT=/run/secrets/flowml-build-ca; fi; \
    pip install --no-cache-dir fastapi==0.104.1 'pydantic>=2.7,<3'
COPY ml-engine/replay ./replay
COPY shared/fixtures/replay-samples.json /app/shared/fixtures/replay-samples.json
ENTRYPOINT ["python", "-m", "replay.schedule"]

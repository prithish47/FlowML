FROM node:24-slim AS frontend-build
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN --mount=type=secret,id=flowml-build-ca \
    if [ -s /run/secrets/flowml-build-ca ]; then export npm_config_cafile=/run/secrets/flowml-build-ca; fi; \
    npm ci --no-audit --no-fund
COPY frontend/ ./
COPY shared/ /app/shared/
RUN npm run build

FROM nginx:alpine AS frontend
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=frontend-build /app/frontend/dist /usr/share/nginx/html

FROM node:24-slim AS backend
WORKDIR /app/backend
COPY backend/package*.json ./
RUN --mount=type=secret,id=flowml-build-ca \
    if [ -s /run/secrets/flowml-build-ca ]; then export npm_config_cafile=/run/secrets/flowml-build-ca; fi; \
    npm ci --omit=dev --no-audit --no-fund
COPY backend/ ./
COPY shared/ /app/shared/
CMD ["node", "server.js"]

FROM python:3.12-slim AS engine
WORKDIR /app/ml-engine
COPY ml-engine/requirements.txt ./
RUN --mount=type=secret,id=flowml-build-ca \
    if [ -s /run/secrets/flowml-build-ca ]; then export PIP_CERT=/run/secrets/flowml-build-ca; fi; \
    pip install --no-cache-dir -r requirements.txt
COPY ml-engine/ ./
COPY shared/ /app/shared/
CMD ["python", "-m", "uvicorn", "main:app", "--host", "0.0.0.0", "--port", "5001"]

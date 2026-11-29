# RideNest executive dashboard: one container = FastAPI (dashboard/api) serving the React build (dashboard/web).
# Built and pushed by .github/workflows/dashboard.yml; run by Azure Container Apps (infra/modules/dashboard).

FROM node:22.15.0-alpine3.21 AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

FROM python:3.12.10-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 STATIC_DIR=/app/web/dist
WORKDIR /app/api
COPY api/requirements.txt ./
RUN pip install -r requirements.txt
COPY api/app ./app
COPY --from=web /web/dist /app/web/dist
RUN useradd --uid 10001 --no-create-home --shell /usr/sbin/nologin dashboard
USER 10001
EXPOSE 8000
# Container Apps terminates TLS in front of the container; trust its X-Forwarded-* headers.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--forwarded-allow-ips", "*"]

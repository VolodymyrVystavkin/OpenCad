FROM docker.io/library/node:22-alpine AS frontend
WORKDIR /build
COPY frontend/package*.json ./
RUN npm ci --no-fund --no-audit
COPY frontend/ ./
RUN npm run build

FROM docker.io/library/python:3.13-slim AS app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends \
    libgl1 libx11-6 libexpat1 libstdc++6 \
    && rm -rf /var/lib/apt/lists/*
COPY backend/requirements.txt ./backend/
RUN pip install --no-cache-dir -r backend/requirements.txt
COPY backend/__init__.py backend/main.py backend/models.py backend/geometry.py ./backend/
COPY --from=frontend /build/dist/opencad/browser/ ./frontend/dist/opencad/browser/
USER 10001:10001
EXPOSE 8765
CMD ["python", "-m", "uvicorn", "backend.main:app", "--host", "0.0.0.0", "--port", "8765"]

FROM app AS tests
USER root
COPY backend/requirements-dev.txt ./backend/
RUN pip install --no-cache-dir -r backend/requirements-dev.txt
COPY backend/testing.py backend/test_api.py ./backend/
COPY backend/document*.py backend/test_document.py ./backend/
COPY contracts/ ./contracts/
USER 10001:10001
CMD ["python", "-m", "pytest", "backend", "-q", "-p", "no:cacheprovider"]

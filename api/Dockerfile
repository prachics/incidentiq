# Build context is the repository root (see docker-compose.yml).

FROM node:22-slim AS ui
WORKDIR /ui
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

FROM python:3.12-slim
WORKDIR /app
ENV PYTHONUNBUFFERED=1 PYTHONPATH=/app/api:/app HF_HOME=/opt/models

# The CPU-only PyTorch build goes in BEFORE the project, so pip already has a
# satisfying torch when sentence-transformers asks for one. The default wheel
# carries CUDA libraries that are dead weight here and took the image to 9.7GB.
RUN pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu torch

# Dependencies only, against an empty package, so editing code does not reinstall
# them or fetch the model again. The code itself is read from PYTHONPATH.
COPY pyproject.toml ./
RUN mkdir -p api/incidentiq && touch api/incidentiq/__init__.py \
    && pip install --no-cache-dir . && pip uninstall -y incidentiq

# The embedding model is part of the image, so a running container needs no network.
ARG EMBEDDING_MODEL=BAAI/bge-small-en-v1.5
RUN python -c "from sentence_transformers import SentenceTransformer as S; S('${EMBEDDING_MODEL}')"
ENV HF_HUB_OFFLINE=1

COPY api/incidentiq ./api/incidentiq
# Schema, sample data, setup script, and the evaluation package the UI reads from.
COPY db ./db
COPY seeds ./seeds
COPY scripts ./scripts
COPY evals ./evals
COPY --from=ui /ui/dist ./frontend/dist

EXPOSE 8000
CMD ["uvicorn", "incidentiq.api.main:app", "--host", "0.0.0.0", "--port", "8000"]

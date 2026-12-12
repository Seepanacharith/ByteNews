FROM python:3.12-slim-bookworm
WORKDIR /app
ENV MALLOC_ARENA_MAX=2 MALLOC_TRIM_THRESHOLD_=65536 TOKENIZERS_PARALLELISM=false OPENBLAS_NUM_THREADS=1 PYTHONDONTWRITEBYTECODE=1 INFERENCE_HOST=:: INFERENCE_PORT=7101 MODEL_DIR=/app/weights
COPY requirements.txt download_models.py inference.py MODEL_LICENSE.txt MODEL_NOTICES.md ./
RUN pip install --no-cache-dir -r requirements.txt && python download_models.py \
    && useradd --create-home spheresvc && chown -R spheresvc:spheresvc /app
USER spheresvc
EXPOSE 7101
CMD ["python","inference.py"]

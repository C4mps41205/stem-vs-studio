FROM python:3.10-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    NODE_ENV=production

WORKDIR /app

# System deps for audio processing.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg libsndfile1 libgomp1 ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Unprivileged runtime user.
RUN groupadd --system app && useradd --system --gid app --home-dir /app --shell /usr/sbin/nologin app

# Python dependencies (Spleeter + TensorFlow + Demucs + Audio Separator + CPU-only PyTorch + audio libs).
COPY requirements.txt ./
RUN pip install --no-cache-dir --upgrade pip setuptools wheel \
    && pip install --no-cache-dir -r requirements.txt

# faster-whisper caches models here; Compose mounts a named volume over it.
RUN mkdir -p /models/whisper

# Copy the processor source.
COPY src ./src
COPY tests ./tests
RUN python -m unittest discover -s tests

# Give the unprivileged user ownership of the app and the model cache volume mount.
RUN chown -R app:app /app /models

EXPOSE 8000

HEALTHCHECK --interval=10s --timeout=3s --start-period=30s --retries=5 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=2)"

USER app
CMD ["python", "-m", "src.server"]

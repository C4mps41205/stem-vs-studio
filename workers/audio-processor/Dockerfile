FROM python:3.10-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    NODE_ENV=production \
    WHISPER_MODEL_SIZE=small \
    WHISPER_MODEL_DIR=/models/whisper

WORKDIR /app

# System deps for audio processing. libgomp1 is required by CTranslate2
# (the faster-whisper inference engine).
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg libsndfile1 libgomp1 ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Python dependencies (Spleeter + TensorFlow + faster-whisper + audio libs).
COPY requirements.txt ./
RUN pip install --no-cache-dir --upgrade pip setuptools wheel \
    && pip install --no-cache-dir -r requirements.txt

# faster-whisper downloads the model from Hugging Face on first transcription.
# It is cached under WHISPER_MODEL_DIR; mount a volume there (docker-compose
# does) so container restarts do not download it again. Model size is
# configurable with WHISPER_MODEL_SIZE (default: small, CPU/int8 inference).
RUN mkdir -p /models/whisper

# Copy the processor source.
COPY src ./src
COPY tests ./tests
RUN python -m unittest discover -s tests

EXPOSE 8000

HEALTHCHECK --interval=10s --timeout=3s --start-period=30s --retries=5 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=2)"

CMD ["python", "-m", "src.server"]
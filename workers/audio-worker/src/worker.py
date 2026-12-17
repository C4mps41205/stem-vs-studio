import json
import os
import time
from datetime import datetime, timezone


def log(event: str, **fields: object) -> None:
    payload = {
        "ts": datetime.now(timezone.utc).isoformat(),
        "service": "audio-worker",
        "event": event,
        **fields,
    }
    print(json.dumps(payload, ensure_ascii=True), flush=True)


def main() -> None:
    # Bootstrap placeholder: real BullMQ-compatible queue consumer will be implemented next.
    # This keeps the worker container runnable and validates config wiring.
    redis_url = os.getenv("REDIS_URL", "redis://localhost:6379")
    database_url = os.getenv("DATABASE_URL", "")
    s3_bucket = os.getenv("S3_BUCKET", "")
    log("worker_started", redis_url=redis_url, database_configured=bool(database_url), s3_bucket=s3_bucket)

    while True:
        log("worker_idle", message="queue consumer not implemented yet")
        time.sleep(30)


if __name__ == "__main__":
    main()

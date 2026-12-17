from __future__ import annotations

import json
from contextlib import contextmanager
from typing import Any, Iterator

from .config import Config


@contextmanager
def connect(config: Config) -> Iterator[Any]:
    # DB connection is handled by the Node.js worker;
    # the processor only needs S3 operations.
    yield


def fetch_job(*args: Any, **kwargs: Any) -> None:
    pass


def mark_job_running(*args: Any, **kwargs: Any) -> None:
    pass


def mark_source_uploaded(*args: Any, **kwargs: Any) -> None:
    pass


def upsert_stem_file_and_track(*args: Any, **kwargs: Any) -> str:
    return ""


def mark_job_succeeded(*args: Any, **kwargs: Any) -> None:
    pass


def mark_job_failed(*args: Any, **kwargs: Any) -> None:
    pass
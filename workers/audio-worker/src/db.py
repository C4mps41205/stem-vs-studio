from __future__ import annotations

import json
from contextlib import contextmanager
from typing import Any, Iterator

import psycopg
from psycopg.rows import dict_row

from .config import Config


@contextmanager
def connect(config: Config) -> Iterator[psycopg.Connection[dict[str, Any]]]:
    conn = psycopg.connect(config.database_url, row_factory=dict_row)
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def fetch_job(conn: psycopg.Connection[dict[str, Any]], job_id: str) -> dict[str, Any] | None:
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT id, user_id, project_id, type, status, input_json, output_json, attempts
            FROM jobs
            WHERE id = %s
            """,
            (job_id,),
        )
        row = cur.fetchone()
    return dict(row) if row else None


def mark_job_running(conn: psycopg.Connection[dict[str, Any]], job_id: str) -> None:
    with conn.cursor() as cur:
        cur.execute(
            """
            UPDATE jobs
            SET status = 'running',
                started_at = COALESCE(started_at, NOW()),
                finished_at = NULL,
                error_code = NULL,
                error_message = NULL,
                updated_at = NOW()
            WHERE id = %s AND status IN ('queued', 'failed')
            """,
            (job_id,),
        )


def mark_source_uploaded(
    conn: psycopg.Connection[dict[str, Any]], *, source_object_key: str, bucket: str
) -> None:
    with conn.cursor() as cur:
        cur.execute(
            """
            UPDATE file_objects
            SET upload_status = 'uploaded', updated_at = NOW()
            WHERE bucket = %s AND object_key = %s AND deleted_at IS NULL
            """,
            (bucket, source_object_key),
        )


def upsert_stem_file_and_track(
    conn: psycopg.Connection[dict[str, Any]],
    *,
    project_id: str,
    user_id: str,
    bucket: str,
    object_key: str,
    stem_kind: str,
    display_name: str,
    display_order: int,
    size_bytes: int,
) -> str:
    with conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO file_objects (
              owner_user_id, bucket, object_key, purpose, mime_type, size_bytes
            )
            VALUES (%s, %s, %s, 'stem', 'audio/wav', %s)
            ON CONFLICT (bucket, object_key)
            DO UPDATE SET
              owner_user_id = EXCLUDED.owner_user_id,
              purpose = EXCLUDED.purpose,
              mime_type = EXCLUDED.mime_type,
              size_bytes = EXCLUDED.size_bytes,
              deleted_at = NULL,
              updated_at = NOW()
            RETURNING id
            """,
            (user_id, bucket, object_key, size_bytes),
        )
        file_row = cur.fetchone()
        if not file_row:
            raise RuntimeError("Failed to upsert file_objects row for stem")
        file_id = str(file_row["id"])

        cur.execute(
            """
            SELECT id FROM tracks
            WHERE project_id = %s AND type = 'stem' AND stem_kind = %s
            ORDER BY created_at ASC
            LIMIT 1
            """,
            (project_id, stem_kind),
        )
        track = cur.fetchone()
        if track:
            cur.execute(
                """
                UPDATE tracks
                SET name = %s,
                    display_order = %s,
                    source_file_id = %s,
                    updated_at = NOW()
                WHERE id = %s
                """,
                (display_name, display_order, file_id, str(track["id"])),
            )
        else:
            cur.execute(
                """
                INSERT INTO tracks (
                  project_id, type, stem_kind, name, display_order, volume_db, pan,
                  is_muted, is_solo, source_file_id
                )
                VALUES (%s, 'stem', %s, %s, %s, 0, 0, FALSE, FALSE, %s)
                """,
                (project_id, stem_kind, display_name, display_order, file_id),
            )
    return file_id


def mark_job_succeeded(
    conn: psycopg.Connection[dict[str, Any]],
    *,
    job_id: str,
    project_id: str,
    output_json: dict[str, Any],
) -> None:
    with conn.cursor() as cur:
        cur.execute(
            """
            UPDATE jobs
            SET status = 'succeeded',
                output_json = %s::jsonb,
                error_code = NULL,
                error_message = NULL,
                finished_at = NOW(),
                updated_at = NOW()
            WHERE id = %s
            """,
            (json.dumps(output_json), job_id),
        )
        cur.execute(
            """
            UPDATE projects
            SET status = 'ready', updated_at = NOW()
            WHERE id = %s
            """,
            (project_id,),
        )


def mark_job_failed(
    conn: psycopg.Connection[dict[str, Any]],
    *,
    job_id: str,
    project_id: str | None,
    error_code: str,
    error_message: str,
) -> None:
    safe_message = (error_message or "Unknown error").strip()[:2000]
    with conn.cursor() as cur:
        cur.execute(
            """
            UPDATE jobs
            SET status = 'failed',
                error_code = %s,
                error_message = %s,
                finished_at = NOW(),
                updated_at = NOW()
            WHERE id = %s
            """,
            (error_code[:100], safe_message, job_id),
        )
        if project_id:
            cur.execute(
                """
                UPDATE projects
                SET status = 'failed', updated_at = NOW()
                WHERE id = %s
                """,
                (project_id,),
            )

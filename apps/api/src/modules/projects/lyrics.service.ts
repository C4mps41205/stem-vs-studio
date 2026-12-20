import { pool } from "../../db/pool.js";
import { fail } from "../../lib/http.js";
import { findOwnedProject } from "./projects.service.js";
import type { LyricsSegment, UpsertLyricsInput } from "./lyrics.schemas.js";

type LyricsRow = {
  content: string;
  language: string | null;
  source: string;
  segments_json: unknown;
};

export type LyricsDocument = {
  content: string;
  language: string | null;
  source: "manual" | "ai";
  segments: LyricsSegment[];
};

const EMPTY_LYRICS: LyricsDocument = {
  content: "",
  language: null,
  source: "manual",
  segments: [],
};

function mapLyrics(row: LyricsRow | undefined): LyricsDocument {
  if (!row) return { ...EMPTY_LYRICS, segments: [] };
  return {
    content: row.content,
    language: row.language,
    source: row.source === "ai" ? "ai" : "manual",
    segments: Array.isArray(row.segments_json) ? (row.segments_json as LyricsSegment[]) : [],
  };
}

async function requireOwnedProject(userId: string, projectId: string): Promise<void> {
  const project = await findOwnedProject(userId, projectId);
  if (!project) fail(404, "project_not_found", "Project not found.");
}

export async function getLyrics(userId: string, projectId: string): Promise<LyricsDocument> {
  await requireOwnedProject(userId, projectId);
  const result = await pool.query<LyricsRow>(
    `SELECT content, language, source, segments_json
     FROM project_lyrics
     WHERE project_id=$1
     LIMIT 1`,
    [projectId]
  );
  return mapLyrics(result.rows[0]);
}

export async function upsertLyrics(
  userId: string,
  projectId: string,
  input: UpsertLyricsInput
): Promise<LyricsDocument> {
  await requireOwnedProject(userId, projectId);
  const segments = input.segments ?? null;
  const result = await pool.query<LyricsRow>(
    `INSERT INTO project_lyrics (project_id, content, language, source, segments_json)
     VALUES ($1,$2,$3,'manual',$4::jsonb)
     ON CONFLICT (project_id) DO UPDATE
       SET content=EXCLUDED.content,
           language=EXCLUDED.language,
           source='manual',
           segments_json=EXCLUDED.segments_json,
           updated_at=NOW()
     RETURNING content, language, source, segments_json`,
    [
      projectId,
      input.content,
      input.language ?? null,
      segments === null ? null : JSON.stringify(segments),
    ]
  );
  return mapLyrics(result.rows[0]);
}

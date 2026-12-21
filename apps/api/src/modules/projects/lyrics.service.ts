import { pool } from "../../db/pool.js";
import { fail } from "../../lib/http.js";
import { findOwnedProject } from "./projects.service.js";
import type { LyricsSegment, UpsertLyricsInput } from "./lyrics.schemas.js";

type LyricsRow = {
  content: string;
  language: string | null;
  source: string;
  segments_json: unknown;
  source_file_id: string | null;
  vocals_file_id: string | null;
  separation_model: string | null;
  analysis_model: string | null;
};

export type LyricsDocument = {
  content: string;
  language: string | null;
  source: "manual" | "ai";
  segments: LyricsSegment[];
  sourceFileId: string | null;
  vocalsFileId: string | null;
  separationModel: string | null;
  analysisModel: string | null;
};

const EMPTY_LYRICS: LyricsDocument = {
  content: "",
  language: null,
  source: "manual",
  segments: [],
  sourceFileId: null,
  vocalsFileId: null,
  separationModel: null,
  analysisModel: null,
};

function mapLyrics(row: LyricsRow | undefined): LyricsDocument {
  if (!row) return { ...EMPTY_LYRICS, segments: [] };
  return {
    content: row.content,
    language: row.language,
    source: row.source === "ai" ? "ai" : "manual",
    segments: Array.isArray(row.segments_json) ? (row.segments_json as LyricsSegment[]) : [],
    sourceFileId: row.source_file_id ?? null,
    vocalsFileId: row.vocals_file_id ?? null,
    separationModel: row.separation_model ?? null,
    analysisModel: row.analysis_model ?? null,
  };
}

async function requireOwnedProject(userId: string, projectId: string): Promise<void> {
  const project = await findOwnedProject(userId, projectId);
  if (!project) fail(404, "project_not_found", "Project not found.");
}

export async function getLyrics(userId: string, projectId: string): Promise<LyricsDocument> {
  await requireOwnedProject(userId, projectId);
  const result = await pool.query<LyricsRow>(
    `SELECT content, language, source, segments_json, source_file_id, vocals_file_id,
            separation_model, analysis_model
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
     RETURNING content, language, source, segments_json, source_file_id, vocals_file_id,
               separation_model, analysis_model`,
    [
      projectId,
      input.content,
      input.language ?? null,
      segments === null ? null : JSON.stringify(segments),
    ]
  );
  return mapLyrics(result.rows[0]);
}

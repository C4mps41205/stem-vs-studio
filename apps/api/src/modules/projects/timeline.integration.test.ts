import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  applyMigrations,
  createDisposableDatabase,
  hasTestDatabase,
  type DisposableDatabase,
} from "../../test-utils/disposable-db.js";
import type { TimelineVersionInput } from "./projects.schemas.js";

const suite = hasTestDatabase() ? describe : describe.skip;

function versionInput(overrides: Partial<TimelineVersionInput> = {}): TimelineVersionInput {
  return {
    source: "manual",
    bpmMode: "fixed",
    bpm: 100,
    beatOffsetMs: 0,
    timeSignatureNum: 4,
    timeSignatureDen: 4,
    tempoMap: [],
    clickSettings: { timbre: "click", subdivision: "1", accent: true, countInBars: 1 },
    markers: [{ label: "Intro", positionMs: 0 }],
    guideCues: [],
    ...overrides,
  };
}

suite("timeline persistence against disposable Postgres", () => {
  let disposable: DisposableDatabase | undefined;
  let pool: import("pg").Pool;
  let service: typeof import("./projects.service.js");
  let userId: string;
  let otherUserId: string;
  let projectId: string;

  beforeAll(async () => {
    disposable = await createDisposableDatabase();
    await applyMigrations();
    ({ pool } = await import("../../db/pool.js"));
    service = await import("./projects.service.js");

    const users = await pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash)
       VALUES ('timeline-owner@example.com','x'),('timeline-other@example.com','x')
       RETURNING id`
    );
    userId = users.rows[0]!.id;
    otherUserId = users.rows[1]!.id;
    const project = await pool.query<{ id: string }>(
      `INSERT INTO projects (user_id, name, status) VALUES ($1,'Song','ready') RETURNING id`,
      [userId]
    );
    projectId = project.rows[0]!.id;
  }, 120_000);

  afterAll(async () => {
    await pool?.end();
    await disposable?.drop();
  }, 60_000);

  it("returns timeline_not_found for a project without versions", async () => {
    const empty = await pool.query<{ id: string }>(
      `INSERT INTO projects (user_id, name) VALUES ($1,'Empty') RETURNING id`,
      [userId]
    );

    await expect(service.getTimelineVersion(userId, empty.rows[0]!.id)).rejects.toMatchObject({
      status: 404,
      code: "timeline_not_found",
    });
  });

  it("creates immutable versions and keeps history after switching current", async () => {
    const first = await service.createTimelineVersion(userId, projectId, versionInput());
    expect(first).toMatchObject({ versionNumber: 1, bpm: 100, source: "manual" });
    expect(first.markers).toHaveLength(1);

    const second = await service.createTimelineVersion(
      userId,
      projectId,
      versionInput({
        bpm: 128,
        markers: [
          { label: "Chorus", positionMs: 4000 },
          { label: "Verse", positionMs: 2000 },
        ],
      })
    );
    expect(second.versionNumber).toBe(2);
    expect(second.id).not.toBe(first.id);

    const current = await service.getTimelineVersion(userId, projectId);
    expect(current.id).toBe(second.id);
    expect(current.markers?.map((marker: { label: string }) => marker.label)).toEqual([
      "Verse",
      "Chorus",
    ]);

    await service.setCurrentTimelineVersion(userId, projectId, first.id);
    const switched = await service.getTimelineVersion(userId, projectId);
    expect(switched.id).toBe(first.id);
    expect(switched.markers).toHaveLength(1);

    const versions = await service.listTimelineVersions(userId, projectId);
    expect(versions.map((version) => version.versionNumber)).toEqual([2, 1]);
  });

  it("hides another user's project on read, create and switch", async () => {
    const current = await service.getTimelineVersion(userId, projectId);
    await expect(service.getTimelineVersion(otherUserId, projectId)).rejects.toMatchObject({
      status: 404,
      code: "project_not_found",
    });
    await expect(
      service.createTimelineVersion(otherUserId, projectId, versionInput())
    ).rejects.toMatchObject({ status: 404, code: "project_not_found" });
    await expect(
      service.setCurrentTimelineVersion(otherUserId, projectId, current.id)
    ).rejects.toMatchObject({ status: 404, code: "project_not_found" });
  });

  it("rejects a timeline version from another project", async () => {
    const otherProject = await pool.query<{ id: string }>(
      `INSERT INTO projects (user_id, name) VALUES ($1,'Other') RETURNING id`,
      [userId]
    );
    const otherTimeline = await service.createTimelineVersion(
      userId,
      otherProject.rows[0]!.id,
      versionInput()
    );

    await expect(
      service.setCurrentTimelineVersion(userId, projectId, otherTimeline.id)
    ).rejects.toMatchObject({ status: 404, code: "timeline_not_found" });
  });

  it("persists guide cues for an owned track and rolls back invalid ones", async () => {
    const track = await pool.query<{ id: string }>(
      `INSERT INTO tracks (project_id, type, name) VALUES ($1,'guide','Guide') RETURNING id`,
      [projectId]
    );
    const asset = await pool.query<{ id: string }>(
      `INSERT INTO cue_assets (slug, language, category, name)
       VALUES ('verse-en','en','song_section','Verse') RETURNING id`
    );

    const version = await service.createTimelineVersion(
      userId,
      projectId,
      versionInput({
        guideCues: [
          {
            trackId: track.rows[0]!.id,
            cueAssetId: asset.rows[0]!.id,
            startMs: 500,
            gainDb: -3,
          },
        ],
      })
    );
    expect(version.guideCues).toEqual([
      expect.objectContaining({ startMs: 500, gainDb: -3, trackId: track.rows[0]!.id }),
    ]);

    const before = await pool.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM timeline_versions WHERE project_id=$1`,
      [projectId]
    );
    await expect(
      service.createTimelineVersion(
        userId,
        projectId,
        versionInput({
          guideCues: [
            {
              trackId: "00000000-0000-4000-8000-000000000099",
              cueAssetId: asset.rows[0]!.id,
              startMs: 0,
            },
          ],
        })
      )
    ).rejects.toMatchObject({ status: 400, code: "invalid_guide_cue" });
    const after = await pool.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM timeline_versions WHERE project_id=$1`,
      [projectId]
    );
    expect(after.rows[0]!.count).toBe(before.rows[0]!.count);
  });

  it("rejects guide cues on a non-guide track", async () => {
    const stemTrack = await pool.query<{ id: string }>(
      `INSERT INTO tracks (project_id, type, name) VALUES ($1,'stem','Vocals') RETURNING id`,
      [projectId]
    );
    const asset = await pool.query<{ id: string }>(
      `SELECT id FROM cue_assets WHERE slug='verse-en' LIMIT 1`
    );

    await expect(
      service.createTimelineVersion(
        userId,
        projectId,
        versionInput({
          guideCues: [
            { trackId: stemTrack.rows[0]!.id, cueAssetId: asset.rows[0]!.id, startMs: 0 },
          ],
        })
      )
    ).rejects.toMatchObject({ status: 400, code: "invalid_guide_cue" });
  });
});

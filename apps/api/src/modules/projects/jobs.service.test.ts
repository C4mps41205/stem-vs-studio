import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "../../lib/http.js";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  getProject: vi.fn(),
  getSourceObjectKey: vi.fn(),
  enqueueAudioJob: vi.fn(),
}));

vi.mock("../../db/pool.js", () => ({ pool: { query: mocks.query } }));
vi.mock("../../lib/queue.js", () => ({ enqueueAudioJob: mocks.enqueueAudioJob }));
vi.mock("./projects.service.js", () => ({
  getProject: mocks.getProject,
  getSourceObjectKey: mocks.getSourceObjectKey,
}));

import {
  createChordAnalysisJob,
  createLyricsAnalysisJob,
  createSeparationJob,
  createTempoAnalysisJob,
  getJob,
  getProjectJobs,
} from "./jobs.service.js";

const userId = "00000000-0000-4000-8000-000000000001";
const projectId = "00000000-0000-4000-8000-000000000004";
const jobId = "00000000-0000-4000-8000-000000000007";

function jobRow(overrides: Record<string, unknown> = {}) {
  return {
    id: jobId,
    user_id: userId,
    project_id: projectId,
    timeline_version_id: null,
    type: "separate",
    status: "queued",
    idempotency_key: `separate:${projectId}:2stems`,
    input_json: { model: "2stems" },
    output_json: null,
    error_code: null,
    error_message: null,
    attempts: 0,
    started_at: null,
    finished_at: null,
    created_at: new Date("2026-01-01T00:00:00Z"),
    updated_at: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getProject.mockResolvedValue({ id: projectId });
  mocks.getSourceObjectKey.mockResolvedValue("users/u/projects/p/source.wav");
});

describe("getJob", () => {
  it("maps an owned job", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [jobRow()] });

    await expect(getJob(userId, jobId)).resolves.toMatchObject({
      id: jobId,
      userId,
      projectId,
      status: "queued",
      input: { model: "2stems" },
    });
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining("WHERE id=$1 AND user_id=$2"),
      [jobId, userId]
    );
  });

  it("hides a foreign or missing job behind job_not_found", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [] });

    await expect(getJob(userId, jobId)).rejects.toMatchObject({
      status: 404,
      code: "job_not_found",
    } satisfies Partial<HttpError>);
  });
});

describe("getProjectJobs", () => {
  it("checks project ownership before listing jobs", async () => {
    mocks.query.mockResolvedValueOnce({
      rows: [jobRow(), jobRow({ id: "other", status: "succeeded" })],
    });

    const jobs = await getProjectJobs(userId, projectId);

    expect(mocks.getProject).toHaveBeenCalledWith(userId, projectId);
    expect(jobs.map((job) => job.id)).toEqual([jobId, "other"]);
  });

  it("propagates project_not_found from the ownership check", async () => {
    mocks.getProject.mockRejectedValueOnce(
      new HttpError(404, "project_not_found", "Project not found.")
    );

    await expect(getProjectJobs(userId, projectId)).rejects.toMatchObject({
      status: 404,
      code: "project_not_found",
    });
    expect(mocks.query).not.toHaveBeenCalled();
  });
});

describe("createSeparationJob", () => {
  it("rejects when the user already has an active job", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [{ id: "active" }] });

    await expect(createSeparationJob(userId, projectId, "2stems")).rejects.toMatchObject({
      status: 409,
      code: "active_job_exists",
    } satisfies Partial<HttpError>);
    expect(mocks.enqueueAudioJob).not.toHaveBeenCalled();
  });

  it("returns the existing succeeded job without enqueueing again (idempotency)", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [jobRow({ status: "succeeded" })] });

    await expect(createSeparationJob(userId, projectId, "2stems")).resolves.toMatchObject({
      id: jobId,
      status: "succeeded",
    });
    expect(mocks.enqueueAudioJob).not.toHaveBeenCalled();
  });

  it("re-queues a previously failed job and enqueues it", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [jobRow({ status: "failed" })] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [jobRow({ status: "queued" })] });

    await expect(createSeparationJob(userId, projectId, "2stems")).resolves.toMatchObject({
      id: jobId,
      status: "queued",
    });
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("SET status='queued'"), [
      jobId,
      expect.stringContaining('"model":"2stems"'),
    ]);
    expect(mocks.enqueueAudioJob).toHaveBeenCalledWith("separate", {
      jobId,
      projectId,
      userId,
      sourceObjectKey: "users/u/projects/p/source.wav",
      model: "2stems",
    });
  });

  it("inserts and enqueues a new job", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [jobRow()] });

    await expect(createSeparationJob(userId, projectId, "2stems")).resolves.toMatchObject({
      id: jobId,
      status: "queued",
    });
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("INSERT INTO jobs"), [
      expect.any(String),
      userId,
      projectId,
      null,
      "separate",
      `separate:${projectId}:2stems`,
      expect.stringContaining('"model":"2stems"'),
    ]);
    expect(mocks.enqueueAudioJob).toHaveBeenCalledTimes(1);
  });

  it("maps a unique violation on insert to 409 active_job_exists", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockRejectedValueOnce(Object.assign(new Error("duplicate"), { code: "23505" }));

    await expect(createSeparationJob(userId, projectId, "2stems")).rejects.toMatchObject({
      status: 409,
      code: "active_job_exists",
    } satisfies Partial<HttpError>);
    expect(mocks.enqueueAudioJob).not.toHaveBeenCalled();
  });

  it("marks the job failed and returns 503 when enqueueing fails", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });
    mocks.enqueueAudioJob.mockRejectedValueOnce(new Error("redis down"));

    await expect(createSeparationJob(userId, projectId, "2stems")).rejects.toMatchObject({
      status: 503,
      code: "queue_unavailable",
    } satisfies Partial<HttpError>);
    expect(mocks.query).toHaveBeenLastCalledWith(
      expect.stringContaining("error_code='queue_unavailable'"),
      [expect.any(String), "redis down"]
    );
  });
});

describe("createTempoAnalysisJob", () => {
  it("creates and enqueues an analyze_tempo job", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [
          jobRow({
            type: "analyze_tempo",
            input_json: { sourceObjectKey: "users/u/projects/p/source.wav" },
          }),
        ],
      });

    await expect(createTempoAnalysisJob(userId, projectId)).resolves.toMatchObject({
      id: jobId,
      type: "analyze_tempo",
    });
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("INSERT INTO jobs"), [
      expect.any(String),
      userId,
      projectId,
      null,
      "analyze_tempo",
      `analyze:${projectId}:users/u/projects/p/source.wav`,
      expect.stringContaining("sourceObjectKey"),
    ]);
    expect(mocks.enqueueAudioJob).toHaveBeenCalledWith("analyze_tempo", {
      jobId: expect.any(String),
      projectId,
      userId,
      sourceObjectKey: "users/u/projects/p/source.wav",
    });
  });

  it("respects the one-active-job guard", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [{ id: "active" }] });

    await expect(createTempoAnalysisJob(userId, projectId)).rejects.toMatchObject({
      status: 409,
      code: "active_job_exists",
    } satisfies Partial<HttpError>);
    expect(mocks.enqueueAudioJob).not.toHaveBeenCalled();
  });

  it("returns 503 and marks the job failed when enqueueing fails", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });
    mocks.enqueueAudioJob.mockRejectedValueOnce(new Error("redis down"));

    await expect(createTempoAnalysisJob(userId, projectId)).rejects.toMatchObject({
      status: 503,
      code: "queue_unavailable",
    } satisfies Partial<HttpError>);
  });
});

describe("createChordAnalysisJob", () => {
  const fileObjectId = "00000000-0000-4000-8000-000000000099";

  it("requires the file to belong to the project and be uploaded", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [] });

    await expect(createChordAnalysisJob(userId, projectId, fileObjectId)).rejects.toMatchObject({
      status: 404,
      code: "file_not_found",
    } satisfies Partial<HttpError>);

    const fileQuery = mocks.query.mock.calls[0];
    expect(fileQuery?.[0]).toContain("p.source_file_id=fo.id");
    expect(fileQuery?.[0]).toContain("upload_status='uploaded'");
    expect(mocks.enqueueAudioJob).not.toHaveBeenCalled();
  });

  it("creates and enqueues an analyze_chords job for a project track", async () => {
    mocks.query
      .mockResolvedValueOnce({
        rows: [
          {
            object_key: "users/u/projects/p/stems/j/guitar.wav",
            is_source: false,
            track_type: "stem",
            stem_kind: "guitar",
            track_name: "Guitar",
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [
          jobRow({
            type: "analyze_chords",
            input_json: { fileObjectId },
          }),
        ],
      });

    await expect(createChordAnalysisJob(userId, projectId, fileObjectId)).resolves.toMatchObject({
      id: jobId,
      type: "analyze_chords",
    });
    expect(mocks.enqueueAudioJob).toHaveBeenCalledWith("analyze_chords", {
      jobId: expect.any(String),
      projectId,
      userId,
      sourceObjectKey: "users/u/projects/p/stems/j/guitar.wav",
      fileObjectId,
      stemKind: "guitar",
      trackName: "Guitar",
    });
  });
});

describe("createLyricsAnalysisJob", () => {
  it("reuses an existing vocals stem and enqueues a transcribe_lyrics job", async () => {
    mocks.query
      .mockResolvedValueOnce({
        rows: [{ source_file_id: "file-source", object_key: "users/u/source.wav" }],
      })
      .mockResolvedValueOnce({
        rows: [{ file_object_id: "file-vocals", object_key: "users/u/vocals.wav" }],
      })
      .mockResolvedValueOnce({ rows: [{ model: "htdemucs_6s" }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [
          jobRow({
            type: "transcribe_lyrics",
            input_json: { sourceFileId: "file-source" },
          }),
        ],
      });

    await expect(createLyricsAnalysisJob(userId, projectId)).resolves.toMatchObject({
      id: jobId,
      type: "transcribe_lyrics",
    });
    expect(mocks.enqueueAudioJob).toHaveBeenCalledWith("transcribe_lyrics", {
      jobId: expect.any(String),
      projectId,
      userId,
      sourceObjectKey: "users/u/source.wav",
      vocalsObjectKey: "users/u/vocals.wav",
      vocalsFileId: "file-vocals",
      separationModel: "htdemucs_6s",
      sourceFileId: "file-source",
    });
  });

  it("rejects a project without an uploaded source", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [] });

    await expect(createLyricsAnalysisJob(userId, projectId)).rejects.toMatchObject({
      status: 409,
      code: "source_not_ready",
    } satisfies Partial<HttpError>);
    expect(mocks.enqueueAudioJob).not.toHaveBeenCalled();
  });

  it("requires a vocals stem instead of forcing a second separation", async () => {
    mocks.query
      .mockResolvedValueOnce({
        rows: [{ source_file_id: "file-source", object_key: "users/u/source.wav" }],
      })
      .mockResolvedValueOnce({ rows: [] });

    await expect(createLyricsAnalysisJob(userId, projectId)).rejects.toMatchObject({
      status: 409,
      code: "vocals_stem_required",
    } satisfies Partial<HttpError>);
    expect(mocks.enqueueAudioJob).not.toHaveBeenCalled();
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "./api";
import { authenticatedRequest } from "./auth";
import { modelsForEngine, SEPARATION_MODEL_IDS, SEPARATION_MODELS } from "./separation-models";
import {
  completeAudioUpload,
  createSeparationJob,
  createUploadTicket,
  findResumableSeparationJob,
  listProjectSeparationJobs,
  MAX_AUDIO_FILE_BYTES,
  pollSeparationJob,
  transferAudioFile,
  validateAudioFile,
  type SeparationJob,
} from "./separation";

vi.mock("./auth", () => ({
  authenticatedRequest: vi.fn(),
}));

const request = vi.mocked(authenticatedRequest);

function audioFile(name = "song.mp3", type = "audio/mpeg", size = 4): File {
  return new File([new Uint8Array(size)], name, { type, lastModified: 1 });
}

function queueApiResponses(...responses: unknown[]) {
  const pending = [...responses];
  request.mockImplementation(async () => pending.shift() as never);
}

function job(
  status: SeparationJob["status"],
  errorMessage: string | null = null,
  model: SeparationJob["model"] = "4stems"
): SeparationJob {
  return {
    id: "job-1",
    projectId: "project-1",
    type: "separate",
    status,
    model,
    errorMessage,
    stems: [],
  };
}

function jobResponse(
  status: SeparationJob["status"],
  errorMessage: string | null = null,
  model: SeparationJob["model"] = "4stems"
): Record<string, unknown> {
  const parsedJob = job(status, errorMessage, model);
  return {
    id: parsedJob.id,
    projectId: parsedJob.projectId,
    type: parsedJob.type,
    status: parsedJob.status,
    errorMessage: parsedJob.errorMessage,
    input: { model: parsedJob.model },
    output: null,
  };
}

describe("audio separation flow", () => {
  beforeEach(() => {
    request.mockReset();
    vi.unstubAllGlobals();
    vi.stubGlobal("fetch", vi.fn());
  });

  it("rejects empty, unsupported, oversized, and non-audio files before requesting an upload", async () => {
    expect(validateAudioFile({ name: "empty.wav", size: 0, type: "audio/wav" })).toContain(
      "not empty"
    );
    expect(validateAudioFile({ name: "notes.txt", size: 20, type: "text/plain" })).toContain(
      "WAV, MP3"
    );
    expect(validateAudioFile({ name: "max.wav", size: MAX_AUDIO_FILE_BYTES, type: "" })).toBeNull();
    expect(
      validateAudioFile({ name: "large.mp3", size: MAX_AUDIO_FILE_BYTES + 1, type: "audio/mpeg" })
    ).toContain("100 MB");
    expect(validateAudioFile({ name: "archive.mp3", size: 20, type: "application/zip" })).toContain(
      "not recognized as audio"
    );

    await expect(createUploadTicket(audioFile("empty.wav", "audio/wav", 0))).rejects.toMatchObject({
      code: "invalid_audio_file",
    });
    expect(request).not.toHaveBeenCalled();
  });

  it("uploads through the signed URL and confirms storage before project creation can proceed", async () => {
    queueApiResponses(
      {
        fileId: "file-1",
        uploadUrl: "http://localhost:9000/signed-upload",
        method: "PUT",
        headers: { "Content-Type": "audio/mpeg" },
      },
      { id: "file-1", status: "uploaded" }
    );
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const file = audioFile();

    const ticket = await createUploadTicket(file);
    await transferAudioFile(file, ticket);
    await completeAudioUpload(ticket.fileId);

    expect(request.mock.calls.map(([path]) => path)).toEqual([
      "/api/uploads/source",
      "/api/uploads/file-1/complete",
    ]);
    expect(request.mock.calls[0]?.[1]).toMatchObject({
      method: "POST",
      body: { fileName: "song.mp3", contentType: "audio/mpeg", sizeBytes: file.size },
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:9000/signed-upload",
      expect.objectContaining({
        method: "PUT",
        credentials: "omit",
        body: file,
      })
    );
  });

  it("keeps a failed storage upload from being marked complete", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("denied", { status: 403 }));
    vi.stubGlobal("fetch", fetchMock);
    const ticket = {
      fileId: "file-1",
      uploadUrl: "http://localhost:9000/signed-upload",
      method: "PUT" as const,
      headers: { "Content-Type": "audio/mpeg" },
    };

    await expect(transferAudioFile(audioFile(), ticket)).rejects.toMatchObject({
      status: 403,
      code: "source_upload_failed",
    });
    expect(request).not.toHaveBeenCalled();
  });

  it("reports interrupted network uploads as recoverable failures", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new TypeError("network disconnected"));
    vi.stubGlobal("fetch", fetchMock);
    const ticket = {
      fileId: "file-1",
      uploadUrl: "http://localhost:9000/signed-upload",
      method: "PUT" as const,
      headers: { "Content-Type": "audio/mpeg" },
    };

    await expect(transferAudioFile(audioFile(), ticket)).rejects.toMatchObject({
      code: "source_upload_failed",
      message: expect.stringContaining("interrupted"),
    });
  });

  it("polls queued and running statuses until the API reports success", async () => {
    const pause = vi.fn(async () => undefined);
    const states = [job("queued"), job("running"), job("succeeded")];
    const readJob = vi.fn(async () => {
      return states.shift() ?? job("failed", "Unexpected extra poll");
    });

    const completed = await pollSeparationJob("job-1", { readJob, pause });
    expect(completed.status).toBe("succeeded");
    expect(readJob).toHaveBeenCalledTimes(3);
    expect(pause).toHaveBeenCalledTimes(2);
  });

  it("retries a failed job without uploading the source again", async () => {
    queueApiResponses(jobResponse("queued"), jobResponse("queued"));
    const states = [job("failed", "Processor unavailable"), job("succeeded")];
    const readJob = vi.fn(async () => states.shift() ?? job("failed", "Unexpected extra poll"));

    const firstJob = await createSeparationJob("project-1", "4stems");
    const failure = await pollSeparationJob(firstJob.id, { readJob });
    expect(failure).toMatchObject({ status: "failed", errorMessage: "Processor unavailable" });
    const retryJob = await createSeparationJob("project-1", "4stems");
    const completed = await pollSeparationJob(retryJob.id, { readJob });
    expect(completed.status).toBe("succeeded");
    expect(request.mock.calls.map(([path]) => path)).toEqual([
      "/api/projects/project-1/separation-jobs",
      "/api/projects/project-1/separation-jobs",
    ]);
    expect(request.mock.calls[0]?.[1]?.body).toEqual({ model: "4stems" });
  });

  it("registers a UI option for every supported separation model", () => {
    expect(SEPARATION_MODELS.map((model) => model.value)).toEqual([...SEPARATION_MODEL_IDS]);
    for (const model of SEPARATION_MODELS) {
      expect(model.stems.length).toBeGreaterThan(0);
      expect(new Set(model.stems).size).toBe(model.stems.length);
      expect(model.shortLabel.trim().length).toBeGreaterThan(0);
      expect(model.icon).toMatch(/^fa-(solid|regular|brands) fa-[a-z0-9-]+$/);
    }
    expect(SEPARATION_MODELS.some((model) => model.badge)).toBe(true);
    expect(SEPARATION_MODELS.filter((model) => model.badge).map((model) => model.value)).toEqual(
      expect.arrayContaining([
        "htdemucs",
        "htdemucs_ft",
        "htdemucs_6s",
        "mdx_extra",
        "mdx_q",
        "mdx_extra_q",
      ])
    );
  });

  it("groups the curated audio-separator models under their engine", () => {
    expect(modelsForEngine("audio-separator").map((model) => model.value)).toEqual([
      "as_mdxnet_voc_ft",
      "as_mdxnet_inst_hq_3",
      "as_kim_vocal_1",
      "as_vr_vocal_4",
    ]);
  });

  it("submits and parses a Demucs separation job", async () => {
    queueApiResponses(jobResponse("queued", null, "htdemucs_6s"));

    await expect(createSeparationJob("project-1", "htdemucs_6s")).resolves.toMatchObject({
      model: "htdemucs_6s",
      status: "queued",
    });
    expect(request).toHaveBeenCalledWith(
      "/api/projects/project-1/separation-jobs",
      expect.objectContaining({ body: { model: "htdemucs_6s" } })
    );
  });

  it("parses all six stem kinds from a completed six-stem Demucs job", async () => {
    const response = jobResponse("succeeded", null, "htdemucs_6s");
    const stemKinds = ["vocals", "drums", "bass", "guitar", "piano", "other"] as const;
    response.output = {
      stems: stemKinds.map((stemKind) => ({
        fileObjectId: `${stemKind}-file`,
        stemKind,
        name: stemKind,
        sizeBytes: 1200,
      })),
    };
    queueApiResponses({ items: [response] });

    await expect(listProjectSeparationJobs("project-1")).resolves.toMatchObject([
      { model: "htdemucs_6s", stems: stemKinds.map((stemKind) => ({ stemKind })) },
    ]);
  });

  it("parses four stem kinds from a four-stem Demucs job", async () => {
    const response = jobResponse("succeeded", null, "mdx_extra");
    const stemKinds = ["vocals", "drums", "bass", "other"] as const;
    response.output = {
      stems: stemKinds.map((stemKind) => ({
        fileObjectId: `${stemKind}-file`,
        stemKind,
        name: stemKind,
        sizeBytes: 1200,
      })),
    };
    queueApiResponses({ items: [response] });

    await expect(listProjectSeparationJobs("project-1")).resolves.toMatchObject([
      { model: "mdx_extra", stems: stemKinds.map((stemKind) => ({ stemKind })) },
    ]);
  });

  it("finds an existing job after an ambiguous submit response", async () => {
    queueApiResponses({
      items: [jobResponse("running", null, "2stems"), jobResponse("queued", null, "4stems")],
    });
    await expect(findResumableSeparationJob("project-1", "4stems")).resolves.toMatchObject({
      id: "job-1",
      status: "queued",
      model: "4stems",
    });
    expect(request).toHaveBeenCalledWith("/api/projects/project-1/jobs", { signal: undefined });
  });

  it("recovers a job that completed before the submit response was received", async () => {
    queueApiResponses({ items: [jobResponse("succeeded", null, "2stems")] });

    await expect(findResumableSeparationJob("project-1", "2stems")).resolves.toMatchObject({
      status: "succeeded",
      model: "2stems",
    });
  });

  it("uses only the API-provided stem file IDs for completed project jobs", async () => {
    const response = jobResponse("succeeded", null, "2stems");
    response.output = {
      stems: [
        { fileObjectId: "file-vocals", stemKind: "vocals", name: "vocals", sizeBytes: 1200 },
        { fileObjectId: "file-other", stemKind: "other", name: "other", sizeBytes: 1800 },
      ],
    };
    queueApiResponses({ items: [response] });

    await expect(listProjectSeparationJobs("project-1")).resolves.toMatchObject([
      {
        id: "job-1",
        model: "2stems",
        stems: [
          { fileObjectId: "file-vocals", stemKind: "vocals" },
          { fileObjectId: "file-other", stemKind: "other" },
        ],
      },
    ]);
  });

  it("rejects malformed completed stem metadata instead of creating broken tracks", async () => {
    const response = jobResponse("succeeded", null, "2stems");
    response.output = {
      stems: [{ stemKind: "vocals", name: "vocals", sizeBytes: 1200 }],
    };
    queueApiResponses({ items: [response] });

    await expect(listProjectSeparationJobs("project-1")).rejects.toMatchObject({
      code: "invalid_job_response",
    });
  });

  it("surfaces queue unavailability instead of fabricating a job state", async () => {
    request.mockRejectedValueOnce(
      new ApiError(503, "queue_unavailable", "Unable to enqueue separation job.")
    );

    await expect(createSeparationJob("project-1", "2stems")).rejects.toMatchObject({
      status: 503,
      code: "queue_unavailable",
    });
  });
});

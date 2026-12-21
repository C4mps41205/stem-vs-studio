import { Router } from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import { requireAuth, type AuthenticatedRequest } from "../../middleware/auth.js";
import { handleRouteError } from "../../lib/http.js";
import {
  chordAnalysisInputSchema,
  completeUploadSchema,
  createProjectSchema,
  createUploadSchema,
  playbackPreferencesSchema,
  separationModelSchema,
  setCurrentTimelineVersionSchema,
  timelineVersionInputSchema,
  timelineVersionsQuerySchema,
} from "./projects.schemas.js";
import {
  completeRecordedTrackSchema,
  createRecordedUploadSchema,
  idParamSchema,
  updateTrackSchema,
} from "./recorded-tracks.schemas.js";
import { waveformPeaksSchema } from "./waveform.schemas.js";
import * as projectService from "./projects.service.js";
import * as recordedTrackService from "./recorded-tracks.service.js";
import * as jobService from "./jobs.service.js";
import * as lyricsService from "./lyrics.service.js";
import { projectIdParamSchema, upsertLyricsSchema } from "./lyrics.schemas.js";

export const projectsRouter = Router();

const recordingUploadLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  // Runs after requireAuth, so authenticated requests are keyed per user.
  keyGenerator: (req) => {
    const userId = (req as AuthenticatedRequest).user?.id;
    return userId ? `user:${userId}` : ipKeyGenerator(req.ip ?? "");
  },
});

projectsRouter.use(requireAuth);

projectsRouter.post("/uploads/source", async (req: AuthenticatedRequest, res) => {
  try {
    const body = createUploadSchema.parse(req.body);
    res.status(201).json(await projectService.createUpload(req.user!.id, body));
  } catch (err) {
    handleRouteError(err, res);
  }
});

projectsRouter.post("/uploads/:fileId/complete", async (req: AuthenticatedRequest, res) => {
  try {
    const body = completeUploadSchema.parse(req.body ?? {});
    res.json(
      await projectService.completeUpload(req.user!.id, req.params.fileId, body.checksumSha256)
    );
  } catch (err) {
    handleRouteError(err, res);
  }
});

projectsRouter.post("/projects", async (req: AuthenticatedRequest, res) => {
  try {
    const body = createProjectSchema.parse(req.body);
    res.status(201).json(await projectService.createProject(req.user!.id, body));
  } catch (err) {
    handleRouteError(err, res);
  }
});

projectsRouter.get("/projects", async (req: AuthenticatedRequest, res) => {
  try {
    res.json({ items: await projectService.listProjects(req.user!.id) });
  } catch (err) {
    handleRouteError(err, res);
  }
});

projectsRouter.get("/projects/:projectId", async (req: AuthenticatedRequest, res) => {
  try {
    res.json(await projectService.getProject(req.user!.id, req.params.projectId));
  } catch (err) {
    handleRouteError(err, res);
  }
});

projectsRouter.get("/projects/:projectId/lyrics", async (req: AuthenticatedRequest, res) => {
  try {
    const projectId = projectIdParamSchema.parse(req.params.projectId);
    res.json(await lyricsService.getLyrics(req.user!.id, projectId));
  } catch (err) {
    handleRouteError(err, res);
  }
});

projectsRouter.post(
  "/projects/:projectId/lyrics-analysis",
  async (req: AuthenticatedRequest, res) => {
    try {
      res
        .status(201)
        .json(await jobService.createLyricsAnalysisJob(req.user!.id, req.params.projectId));
    } catch (err) {
      handleRouteError(err, res);
    }
  }
);

projectsRouter.put("/projects/:projectId/lyrics", async (req: AuthenticatedRequest, res) => {
  try {
    const projectId = projectIdParamSchema.parse(req.params.projectId);
    const body = upsertLyricsSchema.parse(req.body ?? {});
    res.json(await lyricsService.upsertLyrics(req.user!.id, projectId, body));
  } catch (err) {
    handleRouteError(err, res);
  }
});

projectsRouter.patch(
  "/projects/:projectId/playback-preferences",
  async (req: AuthenticatedRequest, res) => {
    try {
      const body = playbackPreferencesSchema.parse(req.body ?? {});
      res.json(
        await projectService.updatePlaybackPreferences(req.user!.id, req.params.projectId, body)
      );
    } catch (err) {
      handleRouteError(err, res);
    }
  }
);

projectsRouter.get("/projects/:projectId/jobs", async (req: AuthenticatedRequest, res) => {
  try {
    res.json({ items: await jobService.getProjectJobs(req.user!.id, req.params.projectId) });
  } catch (err) {
    handleRouteError(err, res);
  }
});

projectsRouter.post(
  "/projects/:projectId/separation-jobs",
  async (req: AuthenticatedRequest, res) => {
    try {
      const body = separationModelSchema.parse(req.body?.model);
      res
        .status(201)
        .json(await jobService.createSeparationJob(req.user!.id, req.params.projectId, body));
    } catch (err) {
      handleRouteError(err, res);
    }
  }
);

projectsRouter.post(
  "/projects/:projectId/tempo-analysis",
  async (req: AuthenticatedRequest, res) => {
    try {
      res
        .status(201)
        .json(await jobService.createTempoAnalysisJob(req.user!.id, req.params.projectId));
    } catch (err) {
      handleRouteError(err, res);
    }
  }
);

projectsRouter.post(
  "/projects/:projectId/chord-analyses",
  async (req: AuthenticatedRequest, res) => {
    try {
      const body = chordAnalysisInputSchema.parse(req.body);
      res
        .status(201)
        .json(
          await jobService.createChordAnalysisJob(
            req.user!.id,
            req.params.projectId,
            body.fileObjectId
          )
        );
    } catch (err) {
      handleRouteError(err, res);
    }
  }
);

projectsRouter.get(
  "/projects/:projectId/chord-analyses",
  async (req: AuthenticatedRequest, res) => {
    try {
      res.json({
        items: await projectService.getChordAnalyses(req.user!.id, req.params.projectId),
      });
    } catch (err) {
      handleRouteError(err, res);
    }
  }
);

projectsRouter.get("/jobs/:jobId", async (req: AuthenticatedRequest, res) => {
  try {
    res.json(await jobService.getJob(req.user!.id, req.params.jobId));
  } catch (err) {
    handleRouteError(err, res);
  }
});

projectsRouter.get("/projects/:projectId/timeline", async (req: AuthenticatedRequest, res) => {
  try {
    res.json(await projectService.getTimelineVersion(req.user!.id, req.params.projectId));
  } catch (err) {
    handleRouteError(err, res);
  }
});

projectsRouter.get(
  "/projects/:projectId/timeline/versions",
  async (req: AuthenticatedRequest, res) => {
    try {
      const { limit } = timelineVersionsQuerySchema.parse(req.query);
      res.json(
        await projectService.listTimelineVersions(req.user!.id, req.params.projectId, limit)
      );
    } catch (err) {
      handleRouteError(err, res);
    }
  }
);

projectsRouter.post("/projects/:projectId/timeline", async (req: AuthenticatedRequest, res) => {
  try {
    const body = timelineVersionInputSchema.parse(req.body);
    res
      .status(201)
      .json(await projectService.createTimelineVersion(req.user!.id, req.params.projectId, body));
  } catch (err) {
    handleRouteError(err, res);
  }
});

projectsRouter.put(
  "/projects/:projectId/timeline/current",
  async (req: AuthenticatedRequest, res) => {
    try {
      const { timelineVersionId } = setCurrentTimelineVersionSchema.parse(req.body);
      res.json(
        await projectService.setCurrentTimelineVersion(
          req.user!.id,
          req.params.projectId,
          timelineVersionId
        )
      );
    } catch (err) {
      handleRouteError(err, res);
    }
  }
);

projectsRouter.post("/projects/:projectId/export", async (req: AuthenticatedRequest, res) => {
  try {
    res
      .status(202)
      .json(await jobService.createRenderExportJob(req.user!.id, req.params.projectId));
  } catch (err) {
    handleRouteError(err, res);
  }
});

projectsRouter.get(
  "/projects/:projectId/exports/latest",
  async (req: AuthenticatedRequest, res) => {
    try {
      res.json(await projectService.getLatestExport(req.user!.id, req.params.projectId));
    } catch (err) {
      handleRouteError(err, res);
    }
  }
);

projectsRouter.get("/exports/:exportId/url", async (req: AuthenticatedRequest, res) => {
  try {
    res.json(await projectService.getExportDownloadUrl(req.user!.id, req.params.exportId));
  } catch (err) {
    handleRouteError(err, res);
  }
});
projectsRouter.get("/files/:fileId/url", async (req: AuthenticatedRequest, res) => {
  try {
    res.json(await projectService.getFileDownloadUrl(req.user!.id, req.params.fileId));
  } catch (err) {
    handleRouteError(err, res);
  }
});

projectsRouter.get("/files/:fileId/waveform", async (req: AuthenticatedRequest, res) => {
  try {
    res.json(await projectService.getFileWaveform(req.user!.id, req.params.fileId));
  } catch (err) {
    handleRouteError(err, res);
  }
});

projectsRouter.post(
  "/projects/:projectId/recorded-tracks/uploads",
  recordingUploadLimiter,
  async (req: AuthenticatedRequest, res) => {
    try {
      const projectId = idParamSchema.parse(req.params.projectId);
      const body = createRecordedUploadSchema.parse(req.body ?? {});
      res
        .status(201)
        .json(await recordedTrackService.createRecordedUpload(req.user!.id, projectId, body));
    } catch (err) {
      handleRouteError(err, res);
    }
  }
);

projectsRouter.post(
  "/projects/:projectId/recorded-tracks/:fileId/complete",
  recordingUploadLimiter,
  async (req: AuthenticatedRequest, res) => {
    try {
      const projectId = idParamSchema.parse(req.params.projectId);
      const fileId = idParamSchema.parse(req.params.fileId);
      const body = completeRecordedTrackSchema.parse(req.body ?? {});
      res
        .status(201)
        .json(
          await recordedTrackService.completeRecordedTrack(req.user!.id, projectId, fileId, body)
        );
    } catch (err) {
      handleRouteError(err, res);
    }
  }
);

projectsRouter.patch("/tracks/:trackId", async (req: AuthenticatedRequest, res) => {
  try {
    const trackId = idParamSchema.parse(req.params.trackId);
    const body = updateTrackSchema.parse(req.body ?? {});
    res.json(await recordedTrackService.updateTrack(req.user!.id, trackId, body));
  } catch (err) {
    handleRouteError(err, res);
  }
});

projectsRouter.delete("/tracks/:trackId", async (req: AuthenticatedRequest, res) => {
  try {
    const trackId = idParamSchema.parse(req.params.trackId);
    await recordedTrackService.deleteRecordedTrack(req.user!.id, trackId);
    res.status(204).end();
  } catch (err) {
    handleRouteError(err, res);
  }
});

projectsRouter.post(
  "/files/:fileId/waveform",
  recordingUploadLimiter,
  async (req: AuthenticatedRequest, res) => {
    try {
      const fileId = idParamSchema.parse(req.params.fileId);
      const body = waveformPeaksSchema.parse(req.body ?? {});
      res
        .status(201)
        .json(await recordedTrackService.storeRecordingWaveform(req.user!.id, fileId, body));
    } catch (err) {
      handleRouteError(err, res);
    }
  }
);

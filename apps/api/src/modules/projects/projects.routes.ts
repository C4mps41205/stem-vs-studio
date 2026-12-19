import { Router } from "express";
import { requireAuth, type AuthenticatedRequest } from "../../middleware/auth.js";
import { handleRouteError } from "../../lib/http.js";
import {
  completeUploadSchema,
  createProjectSchema,
  createUploadSchema,
  playbackPreferencesSchema,
  separationModelSchema
} from "./projects.schemas.js";
import * as projectService from "./projects.service.js";
import * as jobService from "./jobs.service.js";
import * as lyricsService from "./lyrics.service.js";
import { projectIdParamSchema, upsertLyricsSchema } from "./lyrics.schemas.js";

export const projectsRouter = Router();

projectsRouter.use(requireAuth);

projectsRouter.post("/uploads/source", async (req: AuthenticatedRequest, res) => {
  try {
    const body = createUploadSchema.parse(req.body);
    res.status(201).json(await projectService.createUpload(req.user!.id, body));
  } catch (err) { handleRouteError(err, res); }
});

projectsRouter.post("/uploads/:fileId/complete", async (req: AuthenticatedRequest, res) => {
  try {
    const body = completeUploadSchema.parse(req.body ?? {});
    res.json(await projectService.completeUpload(req.user!.id, req.params.fileId, body.checksumSha256));
  } catch (err) { handleRouteError(err, res); }
});

projectsRouter.post("/projects", async (req: AuthenticatedRequest, res) => {
  try {
    const body = createProjectSchema.parse(req.body);
    res.status(201).json(await projectService.createProject(req.user!.id, body));
  } catch (err) { handleRouteError(err, res); }
});

projectsRouter.get("/projects", async (req: AuthenticatedRequest, res) => {
  try {
    res.json({ items: await projectService.listProjects(req.user!.id) });
  } catch (err) { handleRouteError(err, res); }
});

projectsRouter.get("/projects/:projectId", async (req: AuthenticatedRequest, res) => {
  try {
    res.json(await projectService.getProject(req.user!.id, req.params.projectId));
  } catch (err) { handleRouteError(err, res); }
});

projectsRouter.get("/projects/:projectId/lyrics", async (req: AuthenticatedRequest, res) => {
  try {
    const projectId = projectIdParamSchema.parse(req.params.projectId);
    res.json(await lyricsService.getLyrics(req.user!.id, projectId));
  } catch (err) { handleRouteError(err, res); }
});

projectsRouter.put("/projects/:projectId/lyrics", async (req: AuthenticatedRequest, res) => {
  try {
    const projectId = projectIdParamSchema.parse(req.params.projectId);
    const body = upsertLyricsSchema.parse(req.body ?? {});
    res.json(await lyricsService.upsertLyrics(req.user!.id, projectId, body));
  } catch (err) { handleRouteError(err, res); }
});

projectsRouter.patch("/projects/:projectId/playback-preferences", async (req: AuthenticatedRequest, res) => {
  try {
    const body = playbackPreferencesSchema.parse(req.body ?? {});
    res.json(await projectService.updatePlaybackPreferences(req.user!.id, req.params.projectId, body));
  } catch (err) { handleRouteError(err, res); }
});

projectsRouter.get("/projects/:projectId/jobs", async (req: AuthenticatedRequest, res) => {
  try {
    res.json({ items: await jobService.getProjectJobs(req.user!.id, req.params.projectId) });
  } catch (err) { handleRouteError(err, res); }
});

projectsRouter.post("/projects/:projectId/separation-jobs", async (req: AuthenticatedRequest, res) => {
  try {
    const body = separationModelSchema.parse(req.body?.model);
    res.status(201).json(await jobService.createSeparationJob(req.user!.id, req.params.projectId, body));
  } catch (err) { handleRouteError(err, res); }
});

projectsRouter.get("/jobs/:jobId", async (req: AuthenticatedRequest, res) => {
  try {
    res.json(await jobService.getJob(req.user!.id, req.params.jobId));
  } catch (err) { handleRouteError(err, res); }
});

projectsRouter.post("/projects/:projectId/timeline", async (req: AuthenticatedRequest, res) => {
  try {
    const { timelineVersionId } = req.body as { timelineVersionId?: string };
    res.json(await projectService.setTimelineVersion(req.user!.id, req.params.projectId, timelineVersionId ?? ""));
  } catch (err) { handleRouteError(err, res); }
});

projectsRouter.get("/projects/:projectId/timeline", async (req: AuthenticatedRequest, res) => {
  try {
    res.json(await projectService.getTimelineVersion(req.user!.id, req.params.projectId));
  } catch (err) { handleRouteError(err, res); }
});

projectsRouter.post("/projects/:projectId/export", async (req: AuthenticatedRequest, res) => {
  try {
    res.json(await projectService.exportProject(req.user!.id, req.params.projectId));
  } catch (err) { handleRouteError(err, res); }
});

projectsRouter.get("/files/:fileId/url", async (req: AuthenticatedRequest, res) => {
  try {
    res.json(await projectService.getFileDownloadUrl(req.user!.id, req.params.fileId));
  } catch (err) { handleRouteError(err, res); }
});

projectsRouter.get("/files/:fileId/waveform", async (req: AuthenticatedRequest, res) => {
  try {
    res.json(await projectService.getFileWaveform(req.user!.id, req.params.fileId));
  } catch (err) { handleRouteError(err, res); }
});

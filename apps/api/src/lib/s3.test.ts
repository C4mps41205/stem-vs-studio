import { Readable } from "node:stream";
import { S3Client } from "@aws-sdk/client-s3";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../config.js", () => ({
  loadEnv: () => ({
    S3_BUCKET: "stem-vs-studio",
    S3_REGION: "us-east-1",
    S3_ENDPOINT: "http://localhost:9000",
    S3_FORCE_PATH_STYLE: true,
    S3_ACCESS_KEY_ID: "test-access",
    S3_SECRET_ACCESS_KEY: "test-secret",
    UPLOAD_URL_TTL_SECONDS: 900,
    FILE_URL_TTL_SECONDS: 600,
  }),
}));

import { getObjectBytes, objectExists, ObjectSizeLimitError } from "./s3.js";

const send = vi.spyOn(S3Client.prototype, "send");

beforeEach(() => {
  send.mockReset();
});

describe("S3 object reads", () => {
  it("reports only missing objects as absent", async () => {
    const missing = Object.assign(new Error("missing"), {
      name: "NotFound",
      $metadata: { httpStatusCode: 404 },
    });
    send.mockRejectedValueOnce(missing);
    await expect(objectExists("users/u/source.wav")).resolves.toBe(false);

    const storageError = Object.assign(new Error("access denied"), {
      name: "AccessDenied",
      $metadata: { httpStatusCode: 403 },
    });
    send.mockRejectedValueOnce(storageError);
    await expect(objectExists("users/u/source.wav")).rejects.toBe(storageError);

    const bucketError = Object.assign(new Error("bucket missing"), {
      name: "Error",
      Code: "NoSuchBucket",
      $metadata: { httpStatusCode: 404 },
    });
    send.mockRejectedValueOnce(bucketError);
    await expect(objectExists("users/u/source.wav")).rejects.toBe(bucketError);
  });

  it("enforces the read limit for both reported and streamed object sizes", async () => {
    send.mockResolvedValueOnce({
      ContentLength: 4,
      Body: Readable.from([Buffer.from("data")]),
    } as never);
    await expect(getObjectBytes("waveform.json", 3)).rejects.toBeInstanceOf(ObjectSizeLimitError);

    send.mockResolvedValueOnce({
      ContentLength: 2,
      Body: Readable.from([Buffer.from("data")]),
    } as never);
    await expect(getObjectBytes("waveform.json", 3)).rejects.toBeInstanceOf(ObjectSizeLimitError);
  });
});

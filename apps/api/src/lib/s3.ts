import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { loadEnv } from "../config.js";

const env = loadEnv();

const client = new S3Client({
  region: env.S3_REGION,
  endpoint: env.S3_ENDPOINT,
  forcePathStyle: env.S3_FORCE_PATH_STYLE,
  credentials: {
    accessKeyId: env.S3_ACCESS_KEY_ID,
    secretAccessKey: env.S3_SECRET_ACCESS_KEY,
  },
});

export class ObjectSizeLimitError extends Error {
  constructor(maxBytes: number) {
    super(`S3 object exceeds the ${maxBytes} byte read limit`);
    this.name = "ObjectSizeLimitError";
  }
}

export class S3DeleteError extends Error {
  constructor(readonly failedCount: number) {
    super(`S3 failed to delete ${failedCount} object(s)`);
    this.name = "S3DeleteError";
  }
}

function isMissingObjectError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const candidate = error as {
    name?: unknown;
    Code?: unknown;
    $metadata?: { httpStatusCode?: unknown };
  };
  const codes = [candidate.name, candidate.Code];
  return (
    codes.some((code) => code === "NoSuchKey" || code === "NotFound") ||
    (candidate.$metadata?.httpStatusCode === 404 && !codes.includes("NoSuchBucket"))
  );
}

export async function createUploadUrl(
  objectKey: string,
  contentType: string,
  contentLength?: number
): Promise<string> {
  return getSignedUrl(
    client,
    new PutObjectCommand({
      Bucket: env.S3_BUCKET,
      Key: objectKey,
      ContentType: contentType,
      ...(contentLength === undefined ? {} : { ContentLength: contentLength }),
    }),
    { expiresIn: env.UPLOAD_URL_TTL_SECONDS }
  );
}

export async function putObjectBytes(
  objectKey: string,
  body: Uint8Array | string,
  contentType: string
): Promise<void> {
  await client.send(
    new PutObjectCommand({
      Bucket: env.S3_BUCKET,
      Key: objectKey,
      Body: body,
      ContentType: contentType,
    })
  );
}

export async function createDownloadUrl(objectKey: string): Promise<string> {
  return getSignedUrl(client, new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: objectKey }), {
    expiresIn: env.FILE_URL_TTL_SECONDS,
  });
}

export async function getObjectBytes(
  objectKey: string,
  maxBytes: number
): Promise<Uint8Array | null> {
  const response = await (async () => {
    try {
      return await client.send(new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: objectKey }));
    } catch (error) {
      if (isMissingObjectError(error)) return null;
      throw error;
    }
  })();
  if (!response) return null;
  if (response.ContentLength !== undefined && response.ContentLength > maxBytes) {
    throw new ObjectSizeLimitError(maxBytes);
  }
  if (!response.Body) {
    throw new Error("S3 object response did not contain a body");
  }

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  for await (const chunk of response.Body as AsyncIterable<Uint8Array>) {
    totalBytes += chunk.byteLength;
    if (totalBytes > maxBytes) {
      throw new ObjectSizeLimitError(maxBytes);
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, totalBytes);
}

export async function objectExists(objectKey: string): Promise<boolean> {
  try {
    await client.send(new HeadObjectCommand({ Bucket: env.S3_BUCKET, Key: objectKey }));
    return true;
  } catch (error) {
    if (isMissingObjectError(error)) return false;
    throw error;
  }
}

/** Deletes every object under a prefix in batches of 1000. */
export async function deleteObjectsByPrefix(prefix: string): Promise<number> {
  let continuationToken: string | undefined;
  let deleted = 0;
  do {
    const listed = await client.send(
      new ListObjectsV2Command({
        Bucket: env.S3_BUCKET,
        Prefix: prefix,
        ContinuationToken: continuationToken,
      })
    );
    const keys = (listed.Contents ?? [])
      .map((object) => object.Key)
      .filter((key): key is string => Boolean(key));
    for (let index = 0; index < keys.length; index += 1000) {
      const batch = keys.slice(index, index + 1000);
      const response = await client.send(
        new DeleteObjectsCommand({
          Bucket: env.S3_BUCKET,
          Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true },
        })
      );
      const failed = response.Errors?.length ?? 0;
      if (failed > 0) throw new S3DeleteError(failed);
      deleted += batch.length;
    }
    continuationToken = listed.IsTruncated ? listed.NextContinuationToken : undefined;
  } while (continuationToken);
  return deleted;
}

/** Returns the stored object size, or null when the object does not exist. */
export async function getObjectSize(objectKey: string): Promise<number | null> {
  try {
    const response = await client.send(
      new HeadObjectCommand({ Bucket: env.S3_BUCKET, Key: objectKey })
    );
    return response.ContentLength ?? null;
  } catch (error) {
    if (isMissingObjectError(error)) return null;
    throw error;
  }
}

import type { BlobStore } from "./types.ts";
import { getS3BlobStore } from "./s3.ts";
import { getFsBlobStore } from "./fs.ts";

export interface BlobStores {
  /** Uploaded files */
  files: BlobStore;
  /** What anyone may read: listing icons */
  public: BlobStore;
  /** Archived audit logs */
  audit: BlobStore;
}

/** Empty counts as unset */
function set(value: string | undefined): string | undefined {
  return value != null && value !== "" ? value : undefined;
}

/**
 * The blob stores, from the environment. With `S3_BUCKET` set, S3: the public
 * and audit stores use `PUBLIC_S3_BUCKET` and `AUDIT_S3_BUCKET`, else
 * `S3_BUCKET`, all with the same endpoint and keys. Without it, disk.
 */
export function blobStoresFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): BlobStores {
  const bucket = set(env.S3_BUCKET);
  if (bucket == null) {
    const files = getFsBlobStore(env.BLOB_STORE_PATH ?? ".db/blobs/");
    return {
      files,
      public: files,
      audit: getFsBlobStore(env.AUDIT_BLOB_STORE_PATH ?? ".db/audit-blobs/"),
    };
  }
  const s3 = (name: string) =>
    getS3BlobStore({
      bucket: name,
      region: env.S3_REGION,
      endpoint: env.S3_ENDPOINT,
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    });
  const files = s3(bucket);
  const publicBucket = set(env.PUBLIC_S3_BUCKET);
  const auditBucket = set(env.AUDIT_S3_BUCKET);
  return {
    files,
    public: publicBucket != null ? s3(publicBucket) : files,
    audit: auditBucket != null ? s3(auditBucket) : files,
  };
}

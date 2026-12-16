import { blobStoresFromEnv } from "../blob/from-env.ts";

const s3 = { S3_BUCKET: "files", S3_REGION: "auto" };

describe("blobStoresFromEnv", () => {
  it("uses the files bucket for public and audit when theirs are unset or empty", () => {
    for (const env of [
      s3,
      { ...s3, PUBLIC_S3_BUCKET: "", AUDIT_S3_BUCKET: "" },
    ]) {
      const stores = blobStoresFromEnv(env);
      expect(stores.public).toBe(stores.files);
      expect(stores.audit).toBe(stores.files);
    }
  });

  it("uses their own buckets when set", () => {
    const stores = blobStoresFromEnv({
      ...s3,
      PUBLIC_S3_BUCKET: "public",
      AUDIT_S3_BUCKET: "audit",
    });
    expect(stores.public).not.toBe(stores.files);
    expect(stores.audit).not.toBe(stores.files);
    expect(stores.audit).not.toBe(stores.public);
  });
});

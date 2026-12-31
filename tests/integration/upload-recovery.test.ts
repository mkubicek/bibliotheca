import { createHash } from "node:crypto";
import { readdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { adminHost, setupApplication } from "./fixtures.js";

const payload = Buffer.from("# Report");
const metadata = {
  title: "Report",
  slug: "report",
  filename: "report.md",
  sizeBytes: payload.length,
  sha256: createHash("sha256").update(payload).digest("hex"),
  idempotencyKey: "first-attempt",
};

async function setupUpload() {
  const fixture = await setupApplication();
  const { application, admin } = fixture;
  function client(name: string) {
    const { bearerToken } = application.sessions.addToken(name);
    const header = "Bearer " + bearerToken;
    return {
      uploads: application.uploads.forCaller(
        application.sessions.authenticateBearer(header)!,
      ),
      put(
        id: string,
        data = payload,
        contentType = "application/octet-stream",
      ) {
        return admin
          .put("/uploads/" + id)
          .set("Host", adminHost)
          .set("Authorization", header)
          .set("Content-Type", contentType)
          .send(data);
      },
    };
  }
  return { ...fixture, ...client("Editor"), client };
}

afterEach(() => {
  vi.useRealTimers();
});

it("scopes upload status, writes and idempotency keys to the preparing client", async () => {
  const { uploads, client, put } = await setupUpload();
  const { uploadId } = uploads.prepare(metadata);
  const other = client("Reviewer");
  expect(() => other.uploads.status(uploadId)).toThrow(
    expect.objectContaining({ code: "upload_not_found" }),
  );
  await other.put(uploadId).expect(404);
  expect(other.uploads.prepare(metadata).uploadId).not.toBe(uploadId);
  expect(() => uploads.prepare({ ...metadata, title: "Changed" })).toThrow(
    expect.objectContaining({ code: "idempotency_conflict" }),
  );
  const { body } = await put(uploadId).expect(201);
  expect(uploads.prepare(metadata)).toMatchObject({
    status: "committed",
    artifactId: body.artifactId,
    uploadId,
  });
});

it("returns a missing artifact for a committed upload after its artifact is deleted", async () => {
  const { uploads, put, application } = await setupUpload();
  const { uploadId } = uploads.prepare(metadata);
  const { body } = await put(uploadId).expect(201);
  await application.artifacts.deleteArtifact(body.artifactId);
  const missing = expect.objectContaining({
    code: "artifact_not_found",
    status: 404,
  });
  expect(() => uploads.status(uploadId)).toThrow(missing);
  expect(() => uploads.prepare(metadata)).toThrow(missing);
  expect(application.artifacts.listArtifacts()).toEqual([]);
});

it.each(["status", "put", "cleanup", "prepare"])(
  "expires an upload at the deadline through %s and requires a fresh key",
  async (trigger) => {
    const { uploads, put } = await setupUpload();
    vi.useFakeTimers({ toFake: ["Date"] });
    const pending = uploads.prepare(metadata);
    if (!("expiresAt" in pending)) throw Error("Expected a pending upload");
    const deadline = Date.parse(pending.expiresAt);
    vi.setSystemTime(deadline - 1);
    expect(uploads.status(pending.uploadId).status).toBe("pending");
    vi.setSystemTime(deadline);
    if (trigger === "put") await put(pending.uploadId).expect(410);
    if (trigger === "cleanup") uploads.deleteExpired();
    if (trigger === "status")
      expect(uploads.status(pending.uploadId).status).toBe("expired");
    expect(() => uploads.prepare(metadata)).toThrow(
      expect.objectContaining({ code: "upload_expired", status: 410 }),
    );
    const expired = await put(pending.uploadId).expect(410);
    expect(expired.body.error.code).toBe(
      trigger === "prepare" ? "upload_expired" : "upload_not_writable",
    );
    const retry = uploads.prepare({ ...metadata, idempotencyKey: "retry" });
    await put(retry.uploadId).expect(201);
  },
);

it("recovers a partial upload after restart and removes its temporary bytes", async () => {
  const { application, uploads, put } = await setupUpload();
  const { uploadId } = uploads.prepare(metadata);
  const directory = join(
    dirname(application.database.location()!),
    "tmp",
    "uploads",
  );
  await writeFile(join(directory, uploadId + ".part"), payload.subarray(0, 3));
  application.database
    .prepare("UPDATE executor_uploads SET state='receiving' WHERE id=?")
    .run(uploadId);
  await put(uploadId).expect(409);
  await uploads.initialize();
  expect(await readdir(directory)).toEqual([]);
  expect(uploads.prepare(metadata)).toMatchObject({
    uploadId,
    status: "pending",
    lastError: expect.stringMatching(/interrupted/),
  });
  await put(uploadId).expect(201);
  expect(application.artifacts.usedStorageBytes()).toBe(payload.length);
});

it("rejects bad replacement requests without changing the original, then commits one retry", async () => {
  const { application, uploads, put, createHtml } = await setupUpload();
  const original = "<h1>Original</h1>";
  const { id } = await createHtml("Original", "original", original);
  const { uploadId } = uploads.prepareReplacement({
    ...metadata,
    artifactId: id,
  });
  await put(uploadId, payload, "text/plain").expect(415);
  await put(uploadId, payload.subarray(0, 1)).expect(422);
  await put(uploadId, Buffer.alloc(payload.length)).expect(422);
  expect(uploads.status(uploadId)).toMatchObject({
    status: "pending",
    lastError: expect.stringContaining("SHA-256"),
  });
  const { artifacts } = application;
  expect(artifacts.usedStorageBytes()).toBe(Buffer.byteLength(original));
  expect(artifacts.getArtifact(id)?.revision).toBe(1);
  expect(
    (await artifacts.readArtifactRevision(id, 1)).contents.toString(),
  ).toBe(original);
  await put(uploadId).expect(201);
  await put(uploadId).expect(409);
  expect(artifacts.listArtifactRevisions(id)).toHaveLength(2);
  expect((await artifacts.readArtifactRevision(id, 2)).contents).toEqual(
    payload,
  );
});

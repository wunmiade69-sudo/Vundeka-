const DIGEST = /^[a-f0-9]{64}$/;

export class S3ArtifactStore {
  constructor({ client, commands, bucket, serverSideEncryption = 'AES256', kmsKeyId }) {
    if (!client || typeof client.send !== "function") throw new TypeError("An S3-compatible SDK client is required");
    for (const name of ["PutObjectCommand", "GetObjectCommand", "HeadObjectCommand"]) {
      if (typeof commands?.[name] !== "function") throw new TypeError(`Missing S3 command constructor: ${name}`);
    }
    if (typeof bucket !== "string" || !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) throw new TypeError("Invalid artifact bucket");
    if (!["AES256", "aws:kms"].includes(serverSideEncryption)) throw new TypeError("Unsupported S3 server-side encryption mode");
    if (serverSideEncryption === "aws:kms" && (typeof kmsKeyId !== "string" || !kmsKeyId.trim())) throw new TypeError("A KMS key ID is required for aws:kms encryption");
    this.serverSideEncryption = serverSideEncryption;
    this.kmsKeyId = kmsKeyId || null;
    this.client = client;
    this.commands = commands;
    this.bucket = bucket;
  }

  keyForDigest(sha256) {
    if (typeof sha256 !== "string" || !DIGEST.test(sha256)) throw new TypeError("Artifact key must be a lowercase SHA-256 digest");
    return `sha256/${sha256.slice(0, 2)}/${sha256}`;
  }

  async putImmutable(sha256, body, contentLength) {
    const Key = this.keyForDigest(sha256);
    if (!(body instanceof Uint8Array) || !Number.isSafeInteger(contentLength) || contentLength !== body.byteLength) {
      throw new TypeError("Artifact body and content length must match exactly");
    }
    try {
      await this.client.send(new this.commands.PutObjectCommand({
        Bucket: this.bucket, Key, Body: body, ContentLength: contentLength,
        ContentType: "application/vnd.vundeka.source-package+tar",
        ServerSideEncryption: this.serverSideEncryption,
        ...(this.kmsKeyId ? { SSEKMSKeyId: this.kmsKeyId } : {}),
        Metadata: { sha256 }, IfNoneMatch: "*"
      }));
      return { key: Key, created: true };
    } catch (error) {
      if (error?.$metadata?.httpStatusCode !== 412 && error?.name !== "PreconditionFailed") throw error;
      const head = await this.client.send(new this.commands.HeadObjectCommand({ Bucket: this.bucket, Key }));
      if (head.Metadata?.sha256 !== sha256 || Number(head.ContentLength) !== contentLength ||
          (head.ContentType && head.ContentType !== "application/vnd.vundeka.source-package+tar") ||
          (head.ServerSideEncryption && head.ServerSideEncryption !== this.serverSideEncryption) ||
          (this.kmsKeyId && head.SSEKMSKeyId && head.SSEKMSKeyId !== this.kmsKeyId)) {
        throw new Error("Existing content-addressed object failed immutable-object verification");
      }
      return { key: Key, created: false };
    }
  }

  async get(sha256) {
    const Key = this.keyForDigest(sha256);
    return this.client.send(new this.commands.GetObjectCommand({ Bucket: this.bucket, Key }));
  }
}

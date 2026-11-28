import {
  CreateBucketCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, normalize } from "node:path";

export interface ObjectStorage {
  ensureReady(): Promise<void>;
  healthCheck(): Promise<boolean>;
  putObject(key: string, body: string | Uint8Array, contentType?: string): Promise<void>;
  getObject(key: string): Promise<{ body: Uint8Array; contentType: string } | null>;
}

export interface S3StorageConfig {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle?: boolean;
}

export class S3ObjectStorage implements ObjectStorage {
  private readonly client: S3Client;
  private readonly bucket: string;
  private bucketEnsured = false;

  constructor(config: S3StorageConfig) {
    this.bucket = config.bucket;
    this.client = new S3Client({
      endpoint: config.endpoint,
      region: config.region,
      forcePathStyle: config.forcePathStyle ?? true,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
    });
  }

  async ensureReady(): Promise<void> {
    if (this.bucketEnsured) return;
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
      this.bucketEnsured = true;
    } catch {
      await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
      this.bucketEnsured = true;
    }
  }

  async healthCheck(): Promise<boolean> {
    try {
      await this.ensureReady();
      return true;
    } catch {
      return false;
    }
  }

  async putObject(
    key: string,
    body: string | Uint8Array,
    contentType = "application/octet-stream"
  ): Promise<void> {
    await this.ensureReady();
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: typeof body === "string" ? Buffer.from(body, "utf8") : body,
        ContentType: contentType,
      })
    );
  }

  async getObject(key: string): Promise<{ body: Uint8Array; contentType: string } | null> {
    try {
      const res = await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: key,
        })
      );
      if (!res.Body) return null;
      const bytes = await res.Body.transformToByteArray();
      return {
        body: bytes,
        contentType: res.ContentType || "application/octet-stream",
      };
    } catch {
      return null;
    }
  }
}

export class LocalDiskStorage implements ObjectStorage {
  constructor(private readonly rootDir: string) {}

  async ensureReady(): Promise<void> {
    await mkdir(this.rootDir, { recursive: true });
  }

  async healthCheck(): Promise<boolean> {
    await this.ensureReady();
    return true;
  }

  private resolveSafePath(key: string): string {
    const clean = normalize(key).replace(/^(\.\.(\/|\\|$))+/, "");
    return join(this.rootDir, clean);
  }

  async putObject(
    key: string,
    body: string | Uint8Array,
    contentType = "application/octet-stream"
  ): Promise<void> {
    const target = this.resolveSafePath(key);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, typeof body === "string" ? Buffer.from(body, "utf8") : body);
    await writeFile(`${target}.meta.json`, JSON.stringify({ contentType }), "utf8");
  }

  async getObject(key: string): Promise<{ body: Uint8Array; contentType: string } | null> {
    const target = this.resolveSafePath(key);
    try {
      const bytes = await readFile(target);
      let contentType = "application/octet-stream";
      try {
        const meta = JSON.parse(await readFile(`${target}.meta.json`, "utf8")) as {
          contentType?: string;
        };
        if (meta.contentType) contentType = meta.contentType;
      } catch {
        // default content type
      }
      return { body: new Uint8Array(bytes), contentType };
    } catch {
      return null;
    }
  }
}

export function createStorageFromEnv(env: NodeJS.ProcessEnv = process.env): ObjectStorage {
  const endpoint = env.S3_ENDPOINT?.trim();
  const bucket = env.S3_BUCKET?.trim() || "closedcrawl-artifacts";
  const accessKeyId = env.S3_ACCESS_KEY?.trim();
  const secretAccessKey = env.S3_SECRET_KEY?.trim();

  if (endpoint && accessKeyId && secretAccessKey) {
    return new S3ObjectStorage({
      endpoint,
      region: env.S3_REGION?.trim() || "us-east-1",
      bucket,
      accessKeyId,
      secretAccessKey,
      forcePathStyle: env.S3_FORCE_PATH_STYLE !== "false",
    });
  }

  return new LocalDiskStorage(env.LOCAL_STORAGE_DIR?.trim() || "./.closedcrawl-data/objects");
}

import { Inject, Injectable } from '@nestjs/common';
import { createHash, randomUUID } from 'crypto';
import { mkdir, readFile, writeFile } from 'fs/promises';
import { dirname, join, normalize } from 'path';
import { AppConfig, CONFIG } from '@/config';
import { hmacSha256, safeEqual } from '@/common/crypto';

/**
 * Tenant-scoped object storage. Keys are always prefixed with the organization id.
 * Local driver for development; S3-compatible storage is used when S3_BUCKET is set.
 * Downloads go through short-lived HMAC-signed URLs.
 */
@Injectable()
export class StorageService {
  private s3: any;
  private presign: any;

  constructor(@Inject(CONFIG) private readonly cfg: AppConfig) {}

  private async s3Client() {
    if (!this.s3) {
      const { S3Client } = await import('@aws-sdk/client-s3');
      this.s3 = new S3Client({
        region: this.cfg.storage.s3Region,
        endpoint: this.cfg.storage.s3Endpoint,
        forcePathStyle: true,
        credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID ?? '', secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? '' },
      });
      this.presign = (await import('@aws-sdk/s3-request-presigner')).getSignedUrl;
    }
    return this.s3;
  }

  async put(orgId: string, fileName: string, contentType: string, data: Buffer) {
    const safeName = fileName.replace(/[^\w.\-]+/g, '_').slice(-120);
    const key = `${orgId}/${new Date().toISOString().slice(0, 7)}/${randomUUID()}-${safeName}`;
    const checksum = createHash('sha256').update(data).digest('hex');
    if (this.cfg.storage.s3Bucket) {
      const { PutObjectCommand } = await import('@aws-sdk/client-s3');
      await (await this.s3Client()).send(new PutObjectCommand({ Bucket: this.cfg.storage.s3Bucket, Key: key, Body: data, ContentType: contentType, ServerSideEncryption: 'AES256' }));
    } else {
      const path = this.localPath(key);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, data);
    }
    return { key, checksum };
  }

  private localPath(key: string) {
    const p = normalize(join(this.cfg.storage.localDir, key));
    if (!p.startsWith(normalize(this.cfg.storage.localDir))) throw new Error('Invalid storage key');
    return p;
  }

  /** Signed, expiring download URL (5 minutes). */
  async signedUrl(orgId: string, key: string, fileName: string) {
    if (!key.startsWith(`${orgId}/`)) throw new Error('Cross-tenant storage access');
    if (this.cfg.storage.s3Bucket) {
      const { GetObjectCommand } = await import('@aws-sdk/client-s3');
      return this.presign(await this.s3Client(), new GetObjectCommand({ Bucket: this.cfg.storage.s3Bucket, Key: key, ResponseContentDisposition: `attachment; filename="${fileName}"` }), { expiresIn: 300 });
    }
    const exp = Math.floor(Date.now() / 1000) + 300;
    const sig = hmacSha256(this.cfg.jwtSecret, `${key}:${exp}`);
    return `/api/v1/files/download?key=${encodeURIComponent(key)}&exp=${exp}&sig=${sig}`;
  }

  verifyLocal(key: string, exp: number, sig: string) {
    return exp > Date.now() / 1000 && safeEqual(hmacSha256(this.cfg.jwtSecret, `${key}:${exp}`), sig);
  }

  readLocal(key: string) {
    return readFile(this.localPath(key));
  }
}

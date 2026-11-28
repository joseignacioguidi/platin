import { HttpStatus, Injectable } from '@nestjs/common';
import type { AgentUpload } from '@platin/contracts';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { AppException } from '../common/app-exception';
import { ClockService } from '../common/clock.service';
import { AppConfig } from '../config/app-config';
import type { AgentUpload as UploadRow } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/** IMP-01/06: up to 10 MB. */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
/** "Como máximo 24 horas" (regla "Privacidad"). */
const KEPT_MS = 24 * 60 * 60 * 1000;
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** The file as multer gives it (memory storage). */
export interface UploadedFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

/** What a file can be, by its type and, when the browser sends a generic one, its extension. */
const TYPES: { kind: 'STATEMENT' | 'HOLDINGS'; mime: string; extensions: string[] }[] = [
  { kind: 'STATEMENT', mime: 'application/pdf', extensions: ['pdf'] },
  { kind: 'STATEMENT', mime: 'image/jpeg', extensions: ['jpg', 'jpeg'] },
  { kind: 'STATEMENT', mime: 'image/png', extensions: ['png'] },
  { kind: 'STATEMENT', mime: 'image/webp', extensions: ['webp'] },
  { kind: 'HOLDINGS', mime: 'text/csv', extensions: ['csv', 'txt'] },
  {
    kind: 'HOLDINGS',
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    extensions: ['xlsx'],
  },
];

/** The decrypted file, only in memory while it is read. */
export interface UploadContent {
  row: UploadRow;
  data: Buffer;
}

/** IMP-01/06: files sent to the agent, encrypted at rest with AGENT_FILE_KEY (ADR 0045). */
@Injectable()
export class UploadsService {
  private readonly key: Buffer | null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    config: AppConfig,
  ) {
    const raw = config.env.AGENT_FILE_KEY;
    this.key = raw ? Buffer.from(raw, 'base64') : null;
  }

  async create(userId: string, file: UploadedFile | undefined): Promise<AgentUpload> {
    if (!file) throw new AppException('FILE_REQUIRED', HttpStatus.BAD_REQUEST, 'Attach a file');
    if (file.size > MAX_UPLOAD_BYTES) {
      throw new AppException('FILE_TOO_LARGE', HttpStatus.PAYLOAD_TOO_LARGE, 'Up to 10 MB');
    }
    const extension = file.originalname.toLowerCase().split('.').pop() ?? '';
    if (extension === 'xls') {
      throw new AppException(
        'XLS_NOT_SUPPORTED',
        HttpStatus.UNSUPPORTED_MEDIA_TYPE,
        'Save it as XLSX or CSV',
      );
    }
    const type =
      TYPES.find((candidate) => candidate.mime === file.mimetype) ??
      TYPES.find((candidate) => candidate.extensions.includes(extension));
    if (!type) {
      throw new AppException(
        'FILE_TYPE_NOT_SUPPORTED',
        HttpStatus.UNSUPPORTED_MEDIA_TYPE,
        'PDF, an image, CSV or XLSX',
      );
    }
    const row = await this.prisma.agentUpload.create({
      data: {
        userId,
        kind: type.kind,
        fileName: file.originalname.slice(0, 200),
        mimeType: type.mime,
        size: file.size,
        sha256: createHash('sha256').update(file.buffer).digest('hex'),
        data: this.encrypt(file.buffer),
        expiresAt: new Date(this.clock.now().getTime() + KEPT_MS),
      },
    });
    return { id: row.id, kind: row.kind, fileName: row.fileName, size: row.size };
  }

  /** A file of the user that was not processed nor expired. */
  async active(userId: string, id: string): Promise<UploadRow> {
    const row = await this.prisma.agentUpload.findFirst({ where: { id, userId } });
    if (!row) throw AppException.notFound('File not found');
    if (!row.data || row.expiresAt <= this.clock.now()) {
      throw new AppException('FILE_EXPIRED', HttpStatus.GONE, 'Upload the file again');
    }
    return row;
  }

  async read(userId: string, id: string): Promise<UploadContent> {
    const row = await this.active(userId, id);
    return { row, data: this.decrypt(row.data as Uint8Array) };
  }

  /** No cron: expired files lose their content when the agent is used; the hash stays. */
  async cleanup(): Promise<void> {
    await this.prisma.agentUpload.updateMany({
      where: { expiresAt: { lte: this.clock.now() }, NOT: { data: null } },
      data: { data: null },
    });
  }

  private encrypt(plain: Buffer): Uint8Array<ArrayBuffer> {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', this.requireKey(), iv);
    const body = Buffer.concat([cipher.update(plain), cipher.final()]);
    return new Uint8Array(Buffer.concat([iv, cipher.getAuthTag(), body]));
  }

  private decrypt(stored: Uint8Array): Buffer {
    const data = Buffer.from(stored);
    const decipher = createDecipheriv('aes-256-gcm', this.requireKey(), data.subarray(0, IV_BYTES));
    decipher.setAuthTag(data.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
    return Buffer.concat([decipher.update(data.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]);
  }

  private requireKey(): Buffer {
    if (!this.key) {
      throw new AppException(
        'AGENT_UNAVAILABLE',
        HttpStatus.SERVICE_UNAVAILABLE,
        'AGENT_FILE_KEY is not set',
      );
    }
    return this.key;
  }
}

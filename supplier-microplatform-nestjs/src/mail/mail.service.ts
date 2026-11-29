import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import { PrismaService } from '../prisma/prisma.service.js';
import { ENV, type Env } from '../config/env.js';
import { SettingsService } from '../modules/settings/settings.service.js';
import { StorageService } from '../storage/storage.service.js';
import { AppException } from '../common/errors/app.exception.js';
import type { MailLog } from '../generated/prisma/client.js';
import {
  renderMailTemplate,
  type MailTemplateParams,
} from './mail-templates.js';

export interface MailAttachment {
  filename: string;
  path?: string;
  content?: Buffer;
  contentType?: string;
}

export interface SendMailInput {
  templateKey: string;
  to: string[];
  cc?: string[];
  params: MailTemplateParams;
  attachmentIds?: string[];
  relatedType?: string;
  relatedId?: string;
}

interface StoredPayload {
  templateKey?: string;
  params?: MailTemplateParams;
  attachmentIds?: string[];
  html?: string;
  text?: string;
  attachments?: MailAttachment[];
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_MAIL_ATTEMPTS = 5;
const MAX_PAYLOAD_BYTES = 64 * 1024;
const PROCESSING_LEASE_MS = 2 * 60 * 1000;
const RECOVERY_INTERVAL_MS = 30 * 1000;

export function mailRetryDelay(attempt: number): number {
  return Math.min(15 * 60 * 1000, 5000 * 2 ** Math.max(0, attempt - 1));
}

function normalizeEmails(emails: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const email of emails) {
    const trimmed = email?.trim();
    if (!trimmed || !EMAIL_PATTERN.test(trimmed)) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

@Injectable()
export class MailService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MailService.name);
  private readonly transporter: Transporter;
  private readonly inFlight = new Set<Promise<void>>();
  private recoveryTimer?: NodeJS.Timeout;

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly storage: StorageService,
  ) {
    this.transporter = nodemailer.createTransport({
      host: env.MAIL_HOST,
      port: env.MAIL_PORT,
      secure: env.MAIL_SECURE,
      auth: env.MAIL_USER
        ? { user: env.MAIL_USER, pass: env.MAIL_PASS }
        : undefined,
      pool: true,
      maxConnections: 5,
      maxMessages: 100,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 30_000,
    });
  }

  get from(): string {
    return this.env.MAIL_FROM;
  }

  onModuleInit(): void {
    this.processDue();
    this.recoveryTimer = setInterval(
      () => this.processDue(),
      RECOVERY_INTERVAL_MS,
    );
    this.recoveryTimer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.recoveryTimer) clearInterval(this.recoveryTimer);
    await Promise.allSettled(this.inFlight);
    this.transporter.close();
  }

  async sendAccountCreated(
    kind: 'INTERNAL' | 'SUPPLIER',
    to: string[],
    data: { name: string; username: string; password: string },
  ): Promise<{ status: 'PENDING' | 'SKIPPED' }> {
    const platform = await this.settings.getPlatformInfo();
    const loginUrl =
      kind === 'INTERNAL'
        ? `${platform.url}/login`
        : `${platform.url}/supplier/login`;
    const log = await this.send({
      templateKey: 'account.created',
      to,
      params: { ...data, loginUrl, isSupplier: kind === 'SUPPLIER' },
      relatedType: kind === 'INTERNAL' ? 'internal_user' : 'supplier_user',
    });
    return { status: log?.status ?? 'SKIPPED' };
  }

  async sendPasswordReset(
    kind: 'INTERNAL' | 'SUPPLIER',
    to: string[],
    data: { name: string; token: string },
  ): Promise<void> {
    const platform = await this.settings.getPlatformInfo();
    const resetUrlBase =
      kind === 'INTERNAL'
        ? `${platform.url}/reset-password`
        : `${platform.url}/supplier/reset-password`;
    await this.send({
      templateKey: 'account.reset-password',
      to,
      params: {
        name: data.name,
        resetUrl: `${resetUrlBase}?token=${encodeURIComponent(data.token)}`,
      },
      relatedType: kind === 'INTERNAL' ? 'internal_user' : 'supplier_user',
    });
  }

  /** 只持久化 PENDING 日志，SMTP 投递由后台调度器执行。 */
  async send(
    input: SendMailInput,
  ): Promise<{ id: string; status: 'PENDING' } | null> {
    const to = normalizeEmails(input.to);
    const cc = normalizeEmails(input.cc ?? []);
    if (to.length === 0) {
      this.logger.warn(`跳过邮件 ${input.templateKey}：没有有效收件人`);
      return null;
    }

    const payload = {
      templateKey: input.templateKey,
      params: input.params,
      attachmentIds: [...new Set(input.attachmentIds ?? [])],
    };
    let serialized: string;
    try {
      serialized = JSON.stringify(payload);
    } catch {
      throw AppException.validation('邮件模板参数无法序列化');
    }
    if (Buffer.byteLength(serialized, 'utf8') > MAX_PAYLOAD_BYTES) {
      throw AppException.validation('邮件模板参数过大');
    }

    const platform = await this.settings.getPlatformInfo();
    const rendered = renderMailTemplate(
      input.templateKey,
      { appName: platform.name, appUrl: platform.url },
      input.params,
    );
    const log = await this.prisma.mailLog.create({
      data: {
        templateKey: input.templateKey,
        toEmails: to.join(','),
        ccEmails: cc.length ? cc.join(',') : null,
        subject: rendered.subject,
        status: 'PENDING',
        nextAttemptAt: new Date(),
        relatedType: input.relatedType ?? null,
        relatedId: input.relatedId ?? null,
        payload: payload as never,
      },
    });

    this.schedule(log.id);
    return { id: log.id, status: 'PENDING' };
  }

  /** 人工重试会重置自动重试计数，并同步等待本次投递结果。 */
  async retry(
    logId: string,
  ): Promise<{ status: 'PENDING' | 'SENT' | 'FAILED' }> {
    const log = await this.prisma.mailLog.findUnique({ where: { id: logId } });
    if (!log) throw AppException.notFound('邮件日志不存在');
    if (log.status === 'PROCESSING') {
      throw AppException.invalidState('邮件正在投递，请稍后重试');
    }
    await this.prisma.mailLog.update({
      where: { id: logId },
      data: {
        status: 'PENDING',
        attempts: 0,
        error: null,
        nextAttemptAt: new Date(),
        lockedAt: null,
        sentAt: null,
      },
    });
    return this.deliver(logId);
  }

  private schedule(logId: string): void {
    const task = this.deliver(logId)
      .then(() => undefined)
      .catch((error: unknown) => {
        this.logger.error(
          `邮件后台投递失败 ${logId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      });
    this.inFlight.add(task);
    void task.finally(() => this.inFlight.delete(task));
  }

  private processDue(): void {
    const task = this.claimDue()
      .then((ids) => {
        for (const id of ids) this.schedule(id);
      })
      .catch((error: unknown) => {
        this.logger.error(
          `恢复待投递邮件失败: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      });
    this.inFlight.add(task);
    void task.finally(() => this.inFlight.delete(task));
  }

  private async claimDue(): Promise<string[]> {
    const now = new Date();
    const staleBefore = new Date(now.getTime() - PROCESSING_LEASE_MS);
    const rows = await this.prisma.mailLog.findMany({
      where: {
        attempts: { lt: MAX_MAIL_ATTEMPTS },
        OR: [
          {
            status: 'PENDING',
            OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
          },
          { status: 'PROCESSING', lockedAt: { lt: staleBefore } },
        ],
      },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
      take: 20,
    });
    return rows.map((row) => row.id);
  }

  private async deliver(
    logId: string,
  ): Promise<{ status: 'PENDING' | 'SENT' | 'FAILED' }> {
    const now = new Date();
    const staleBefore = new Date(now.getTime() - PROCESSING_LEASE_MS);
    const claimed = await this.prisma.mailLog.updateMany({
      where: {
        id: logId,
        attempts: { lt: MAX_MAIL_ATTEMPTS },
        OR: [
          {
            status: 'PENDING',
            OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
          },
          { status: 'PROCESSING', lockedAt: { lt: staleBefore } },
        ],
      },
      data: {
        status: 'PROCESSING',
        attempts: { increment: 1 },
        lockedAt: now,
        nextAttemptAt: null,
        error: null,
      },
    });
    if (claimed.count !== 1) {
      const current = await this.prisma.mailLog.findUnique({
        where: { id: logId },
        select: { status: true },
      });
      if (!current) throw AppException.notFound('邮件日志不存在');
      return {
        status:
          current.status === 'SENT' || current.status === 'FAILED'
            ? current.status
            : 'PENDING',
      };
    }

    const log = await this.prisma.mailLog.findUnique({ where: { id: logId } });
    if (!log) throw AppException.notFound('邮件日志不存在');
    try {
      const message = await this.renderMessage(log);
      await this.transporter.sendMail({
        from: this.from,
        to: log.toEmails.split(','),
        cc: log.ccEmails ? log.ccEmails.split(',') : undefined,
        subject: message.subject,
        html: message.html,
        text: message.text,
        attachments: message.attachments,
      });
      await this.prisma.mailLog.update({
        where: { id: logId },
        data: {
          status: 'SENT',
          subject: message.subject,
          sentAt: new Date(),
          nextAttemptAt: null,
          lockedAt: null,
          error: null,
        },
      });
      await this.updateRelated(log, 'SENT', null);
      return { status: 'SENT' };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const final = log.attempts >= MAX_MAIL_ATTEMPTS;
      const status = final ? 'FAILED' : 'PENDING';
      await this.prisma.mailLog.update({
        where: { id: logId },
        data: {
          status,
          error: message.slice(0, 1000),
          nextAttemptAt: final ? null : new Date(Date.now() + mailRetryDelay(log.attempts)),
          lockedAt: null,
        },
      });
      await this.updateRelated(log, status, message);
      this.logger.error(
        `邮件发送失败 ${log.templateKey}（第 ${log.attempts} 次）: ${message}`,
      );
      return { status };
    }
  }

  private async renderMessage(log: MailLog): Promise<{
    subject: string;
    html?: string;
    text?: string;
    attachments?: MailAttachment[];
  }> {
    const payload = (log.payload ?? {}) as StoredPayload;
    if (payload.params && payload.templateKey) {
      const platform = await this.settings.getPlatformInfo();
      const rendered = renderMailTemplate(
        payload.templateKey,
        { appName: platform.name, appUrl: platform.url },
        payload.params,
      );
      const ids = payload.attachmentIds ?? [];
      const files = ids.length
        ? await this.prisma.attachment.findMany({
            where: { id: { in: ids } },
            select: {
              id: true,
              fileName: true,
              mimeType: true,
              storageKey: true,
            },
          })
        : [];
      const byId = new Map(files.map((file) => [file.id, file]));
      const attachments = ids.flatMap((id) => {
        const file = byId.get(id);
        if (!file) throw AppException.notFound(`邮件附件 ${id} 不存在`);
        return [{
          filename: file.fileName,
          path: this.storage.absolutePath(file.storageKey),
          contentType: file.mimeType,
        }];
      });
      return { ...rendered, attachments };
    }

    // 兼容迁移前的历史日志；新任务不会持久化 HTML 或绝对路径。
    return {
      subject: log.subject,
      html: payload.html,
      text: payload.text,
      attachments: payload.attachments,
    };
  }

  private async updateRelated(
    log: MailLog,
    status: 'PENDING' | 'SENT' | 'FAILED',
    error: string | null,
  ): Promise<void> {
    if (log.relatedType !== 'inquiry_supplier' || !log.relatedId) return;
    await this.prisma.inquirySupplier.update({
      where: { id: log.relatedId },
      data: {
        mailStatus: status,
        mailError: error?.slice(0, 1000) ?? null,
        ...(status === 'SENT' ? { sentAt: new Date() } : {}),
      },
    });
  }
}

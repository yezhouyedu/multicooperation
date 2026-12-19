import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Prisma } from '@prisma/client';

export const defaultFinance = {
  enabled: false, version: 'initial', fields: ['姓名', '身份证号码'],
  guidance: '为完成报酬发放，财务需要收集您的姓名和身份证号码。本页信息仅用于财务发放报酬，我们将严格保密，财务工作完成后即删除。请务必确保所填姓名和身份证号码准确无误；如信息填写不正确，将导致报酬发放失败。本页信息为必填项，填写完成后方可进入匹配。感谢您的配合。',
};

export type FinanceSubmission = { ticket: string; values: string[] };
type Form = Pick<typeof defaultFinance, 'fields' | 'guidance' | 'version'>;
type Envelope = Form & { participantId: string; expires: number };
export function financeKey() {
  const value = process.env.FINANCE_IDENTITY_KEY ?? '';
  if (!/^[a-f0-9]{64}$/i.test(value)) throw new ServiceUnavailableException('财务密钥未配置，请联系研究员');
  return Buffer.from(value, 'hex');
}

function sign(text: string) {
  return createHmac('sha256', financeKey()).update(`finance-admission-v1:${text}`).digest();
}

export function challenge(participantId: string, { fields, guidance, version }: Form) {
  const payload = Buffer.from(JSON.stringify({ participantId, fields, guidance, version, expires: Date.now() + 1800000 })).toString('base64url');
  return { fields, guidance, ticket: `${payload}.${sign(payload).toString('base64url')}` };
}

function verified(participantId: string, submission: FinanceSubmission) {
  const invalid = new BadRequestException('补全页已失效，请重新登录');
  if (typeof submission.ticket !== 'string') throw invalid;
  const [payload, signature, extra] = submission.ticket.split('.');
  if (!payload || !signature || extra !== undefined) throw invalid;
  const mac = Buffer.from(signature, 'base64url');
  if (mac.length !== 32 || !timingSafeEqual(mac, sign(payload))) throw invalid;
  const data = JSON.parse(Buffer.from(payload, 'base64url').toString()) as Envelope;
  if (data.participantId !== participantId || data.expires <= Date.now()) throw invalid;
  if (!Array.isArray(submission.values) || submission.values.length !== data.fields.length ||
    submission.values.some(v => typeof v !== 'string' || !v.trim())) throw new BadRequestException('请填写全部必填项');
  return { fields: data.fields, guidance: data.guidance, version: data.version, values: submission.values.map(v => v.trim()) };
}

type RecordContext = { participantId: string; sessionId: string; schemaVersion: string };
function binding(row: RecordContext) {
  return Buffer.from(JSON.stringify([row.participantId, row.sessionId, row.schemaVersion]));
}

export async function storeFinance(tx: Prisma.TransactionClient, participantId: string, sessionId: string, phone: string, submission?: FinanceSubmission) {
  if (!submission) return;
  const form = verified(participantId, submission);
  const context = { participantId, sessionId, schemaVersion: form.version };
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', financeKey(), iv);
  cipher.setAAD(binding(context));
  const ciphertext = Buffer.concat([iv, cipher.update(JSON.stringify({ phone, ...form }), 'utf8'), cipher.final(), cipher.getAuthTag()]);
  await tx.financeIdentity.create({ data: { ...context, ciphertext: ciphertext.toString('base64') } });
}

export function openFinance(row: RecordContext & { ciphertext: string }) {
  const bytes = Buffer.from(row.ciphertext, 'base64');
  const cipher = createDecipheriv('aes-256-gcm', financeKey(), bytes.subarray(0, 12));
  cipher.setAAD(binding(row));
  cipher.setAuthTag(bytes.subarray(-16));
  return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()]).toString()) as Form & { phone: string; values: string[] };
}

// Two live waiters can coexist after a network interruption. Keep exactly one finance record per person.
export async function moveWaitingFinance(tx: Prisma.TransactionClient, participantId: string, from: string, sessionId: string) {
  const row = await tx.financeIdentity.findUnique({ where: { sessionId_participantId: { sessionId: from, participantId } } });
  if (!row) return;
  const form = openFinance(row);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', financeKey(), iv);
  cipher.setAAD(binding({ ...row, sessionId }));
  const bytes = Buffer.concat([iv, cipher.update(JSON.stringify(form)), cipher.final(), cipher.getAuthTag()]);
  await tx.financeIdentity.update({ where: { id: row.id }, data: { sessionId, ciphertext: bytes.toString('base64') } });
}

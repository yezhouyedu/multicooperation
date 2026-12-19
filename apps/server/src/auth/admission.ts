import { ConflictException, Injectable, OnModuleDestroy, OnModuleInit, Logger } from '@nestjs/common';
import type { Admission, Prisma, PrismaClient } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';

type Tx = Prisma.TransactionClient;
export const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
export const newToken = () => randomBytes(32).toString('hex');
export const confirmation = (now: Date) => new Date(+now + 300000);
export const admissionOptions = { maxWait: 30000, timeout: 30000, isolationLevel: 'ReadCommitted' as const };

export function admissionVariables(
  row?: Pick<
    Admission,
    'round' | 'enteredAt' | 'endedAt' | 'reason' | 'attempts' | 'expirations' | 'version' | 'blocked' | 'rejected'
  >,
) {
  const matched = row?.reason === 'matched' && row.endedAt ? row.endedAt : null;
  return {
    queueRound: row?.round ?? null,
    queueEnteredAt: row?.enteredAt ?? null,
    queueMatchedAt: matched,
    queueWaitSeconds: matched && row?.enteredAt ? (+matched - +row.enteredAt) / 1000 : null,
    queueAttemptCount: row?.attempts ?? null,
    queueExpiredCount: row?.expirations ?? null,
    queueEndReason: row?.enteredAt ? row.reason : null,
    duplicateLoginBlockedCount: row?.blocked ?? null,
    reloginCount: row ? row.version - (row.reason === 'legacy_matched' ? 0 : 1) : null,
    staleWriteRejectedCount: row?.rejected ?? null,
  };
}

export async function admissionLock(tx: Tx) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('experiment-pairing-admission'))`;
}

export function queueState(row: Admission, now: number) {
  if (row.reason) return row.reason;
  const offline = +(row.lastSeenAt ?? 0) + 60000;
  const unconfirmed = +(row.confirmAt ?? 0) + 60000;
  if (now >= Math.min(offline, unconfirmed)) return offline <= unconfirmed ? 'offline' : 'unconfirmed';
  if (now >= +(row.lastSeenAt ?? 0) + 15000) return 'paused';
  return now >= +(row.confirmAt ?? 0) ? 'confirm' : 'online';
}

export async function endWait(tx: Tx, row: Admission, reason: string, now: Date) {
  const expired = ['offline', 'unconfirmed'].includes(reason);
  const endedAt = expired ? new Date(Math.min(+(row.lastSeenAt ?? 0), +(row.confirmAt ?? 0)) + 60000) : now;
  const result = await tx.admission.updateMany({
    where: { id: row.id, reason: null },
    data: {
      reason,
      endedAt,
      ...(expired ? { expirations: { increment: 1 } } : {}),
    },
  });
  if (result.count)
    await tx.session.updateMany({
      where: { id: row.sessionId, status: 'WAITING' },
      data: { status: 'QUEUE_ENDED' },
    });
}

// Every decision (including a delayed heartbeat) checks expiry under the same lock as pairing.
export async function currentQueue(tx: Tx) {
  const { number: round } = await tx.queueRound.findUniqueOrThrow({ where: { id: 'default' } });
  const config = await tx.experimentConfig.findUnique({ where: { id: 'default' } });
  const scope = {
    round,
    runId: config?.activeExperimentRunId ?? null,
    mode: config?.activeExperimentMode ?? 'manual',
  };
  const rows = await tx.admission.findMany({
    where: { reason: null },
    orderBy: [{ enteredAt: 'asc' }, { id: 'asc' }],
  });
  const enabled = new Set(
    (rows.length
      ? await tx.participant.findMany({
          where: { id: { in: rows.map((r) => r.participantId) }, isActive: true },
          select: { id: true },
        })
      : []
    ).map((p) => p.id),
  );
  const now = new Date();
  const active: Admission[] = [];
  for (const row of rows) {
    const state = queueState(row, +now);
    if (state === 'offline' || state === 'unconfirmed') await endWait(tx, row, state, now);
    else if (
      row.round !== round ||
      row.runId !== scope.runId ||
      row.mode !== scope.mode ||
      !enabled.has(row.participantId)
    )
      await endWait(tx, row, 'round_closed', now);
    else active.push(row);
  }
  return { scope, active, now };
}

export async function rotateQueue(tx: Tx, reason: string) {
  const { active, now } = await currentQueue(tx);
  for (const row of active) await endWait(tx, row, reason, now);
  await tx.queueRound.update({ where: { id: 'default' }, data: { number: { increment: 1 } } });
  return active.length;
}

export async function stopWaiting(
  db: PrismaClient,
  input: { round: number; ids: string[]; all?: boolean; confirmed: boolean },
) {
  return db.$transaction(async (tx) => {
    await admissionLock(tx);
    const { scope, active, now } = await currentQueue(tx);
    const selected = active.filter((row) => Array.isArray(input.ids) && input.ids.includes(row.id));
    if (
      input.confirmed !== true ||
      scope.round !== input.round ||
      !selected.length ||
      selected.length !== input.ids.length ||
      (input.all === true ? active.length !== selected.length : selected.length !== 1)
    )
      throw new ConflictException('队列已变化，请刷新后确认');
    if (input.all === true) await rotateQueue(tx, 'admin_all');
    else await endWait(tx, selected[0], 'admin', now);
    return { ended: selected.length };
  }, admissionOptions);
}

@Injectable()
export class QueueExpiry implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running = false;
  constructor(private readonly db: PrismaService) {}
  onModuleInit() {
    this.timer = setInterval(() => void this.sweep(), 5000);
    this.timer.unref();
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }
  private async sweep() {
    if (this.running) return;
    this.running = true;
    try {
      const cutoff = new Date(Date.now() - 60000);
      if (
        await this.db.admission.findFirst({
          where: { reason: null, OR: [{ lastSeenAt: { lte: cutoff } }, { confirmAt: { lte: cutoff } }] },
          select: { id: true },
        })
      )
        await this.db.$transaction(async (tx) => {
          await admissionLock(tx);
          await currentQueue(tx);
        }, admissionOptions);
    } catch {
      Logger.warn('Waiting queue sweep deferred');
    } finally {
      this.running = false;
    }
  }
}

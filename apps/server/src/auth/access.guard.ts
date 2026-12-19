import {
  BadRequestException,
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import { tokenHash } from './admission';

@Injectable()
export class AccessGuard implements CanActivate {
  constructor(private readonly db: PrismaService) {}

  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<Request>();
    const route: string = req.route.path;
    if (
      req.method !== 'POST' ||
      route.endsWith('/restore-latest') ||
      !(route.startsWith('/experiment/session/:code/') || route.startsWith('/ai/'))
    )
      return true;
    const code = String(req.params.code ?? req.body?.sessionCode ?? '').toUpperCase();
    const body = req.body ?? {};
    const token = req.get('x-experiment-token') || body.loginToken;
    delete body.loginToken;
    const pid = req.get('x-experiment-participant') || body.participantId || req.get('x-participant-id');
    if (!pid || typeof pid !== 'string' || !code) throw new BadRequestException('缺少场次或参与者');
    const pair = await this.db.pairing.findFirst({ where: { session: { code } } });
    const role = pair?.participantAId === pid ? 'A' : pair?.participantBId === pid ? 'B' : null;
    if (
      !role ||
      [body.participantId, req.get('x-participant-id')].some((id) => id && id !== pid) ||
      (body.role && String(body.role).toUpperCase() !== role) ||
      (route.endsWith('/a-submit') && role !== 'A')
    )
      throw new BadRequestException('参与者与操作不一致');
    const scope = {
      sessionId: pair!.sessionId,
      participantId: pid,
      reason: { in: ['matched', 'legacy_matched'] },
    };
    const digest = typeof token === 'string' && token ? tokenHash(token) : '';
    // Conditional renewal and takeover update the same row. A stale POST never renews the new lease.
    const accepted = await this.db.admission.updateMany({
      where: { ...scope, tokenHash: digest },
      data: { lastSeenAt: new Date() },
    });
    if (accepted.count) return true;
    if (digest)
      await this.db.admission.updateMany({
        where: { ...scope, tokenHash: { not: digest } },
        data: { rejected: { increment: 1 } },
      });
    throw new UnauthorizedException('登录已失效，请使用当前实验页面');
  }
}

import { BadRequestException, Body, Controller, ForbiddenException, Get, Header, Post, UseGuards } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { defaultFinance, financeKey, openFinance } from '../auth/finance';
import { PrismaService } from '../prisma/prisma.service';
import { AdminAuthService } from './admin-auth.service';
import { AdminAuthGuard } from './admin-auth.guard';

@Controller('admin/finance')
@UseGuards(AdminAuthGuard)
export class FinanceController {
  constructor(private db: PrismaService, private auth: AdminAuthService) {}

  @Get('config')
  async config() {
    return (await this.db.financeConfig.findUnique({ where: { id: 'default' } })) ?? defaultFinance;
  }

  @Post('config')
  async save(@Body() input: typeof defaultFinance) {
    if (typeof input.enabled !== 'boolean' || typeof input.guidance !== 'string' || !input.guidance.trim()
      || !Array.isArray(input.fields) || !input.fields.length || input.fields.some(f => typeof f !== 'string' || !f.trim())) {
      throw new BadRequestException('请填写指导语和所有字段名称');
    }
    if (input.enabled) financeKey();
    const fields = input.fields.map(f => f.trim());
    if (new Set(fields).size !== fields.length) throw new BadRequestException('字段名称不能重复');
    const data = { fields, guidance: input.guidance.trim(), enabled: input.enabled, version: randomUUID() };
    return this.db.financeConfig.upsert({ where: { id: 'default' }, create: { ...data, id: 'default' }, update: data });
  }

  @Get('records')
  @Header('Cache-Control', 'no-store')
  async list() {
    const rows = await this.db.financeIdentity.findMany({ orderBy: { createdAt: 'desc' } });
    const sessions = await this.db.session.findMany({ where: { id: { in: rows.map(r => r.sessionId) } }, select: { id: true, code: true, status: true } });
    const byId = new Map(sessions.map(s => [s.id, s]));
    return rows.map(row => ({
      id: row.id, createdAt: row.createdAt, session: byId.get(row.sessionId)?.code ?? '已归档',
      status: byId.get(row.sessionId)?.status ?? null, phone: `***${openFinance(row).phone.slice(-4)}`,
    }));
  }

  @Post('records')
  @Header('Cache-Control', 'no-store')
  async process(@Body() input: { action: 'export' | 'delete'; password: string; ids: string[]; confirm?: string }) {
    if (typeof input.password !== 'string' || !this.auth.verifyPassword(input.password)) throw new ForbiddenException('请重新核对管理密码');
    const { action, ids } = input;
    if (!['export', 'delete'].includes(action) || !Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== 'string')
      || (action === 'delete' && input.confirm !== '确认删除')) throw new BadRequestException('请选择记录并确认操作');
    return this.db.$transaction(async tx => {
      const rows = await tx.financeIdentity.findMany({ where: { id: { in: ids } } });
      if (rows.length !== ids.length) throw new BadRequestException('记录已变更，请刷新后重新选择');
      const digest = createHash('sha256').update(JSON.stringify([...ids].sort())).digest('hex');
      await tx.financeAudit.create({ data: { action, count: ids.length, digest } });
      if (action === 'export') {
        return { records: rows.map(row => ({ id: row.id, sessionId: row.sessionId, participantId: row.participantId,
          createdAt: row.createdAt, ...openFinance(row) })) };
      }
      const deleted = await tx.financeIdentity.deleteMany({ where: { id: { in: ids } } });
      if (deleted.count !== rows.length) throw new BadRequestException('记录已变更');
      return deleted;
    });
  }
}

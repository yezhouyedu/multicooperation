import { Body, CanActivate, ConflictException, Controller, ExecutionContext, Get, Injectable, Param, Post, Query, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { AdminAuthGuard } from '../admin/admin-auth.guard';
import { PrismaService } from '../prisma/prisma.service';
import { monitor, personDetail, queueOverview, updatePresence } from './presence';
import { stopWaiting } from '../auth/admission';

@Injectable()
export class PreFormalGuard implements CanActivate {
  constructor(private readonly db: PrismaService) {}
  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<Request>();
    const code = request.params.code;
    if (request.method === 'POST' && typeof code === 'string' &&
      await this.db.sessionPresence.findFirst({ where: { session: { code: code.toUpperCase() }, held: true }, select: { sessionId: true } }))
      throw new ConflictException('本组已暂停或终止，请联系实验负责人');
    return true;
  }
}

@Controller()
export class PresenceController {
  constructor(private readonly db: PrismaService) {}

  @Get('admin/queue')
  @UseGuards(AdminAuthGuard)
  queue() { return queueOverview(this.db); }

  @Post('admin/queue/end')
  @UseGuards(AdminAuthGuard)
  endQueue(@Body() body: Parameters<typeof stopWaiting>[1]) { return stopWaiting(this.db,body); }

  @Get('admin/monitor/:code/person/:role')
  @UseGuards(AdminAuthGuard)
  detail(@Param('code') code:string,@Param('role') role:string) {
    return personDetail(this.db,code.toUpperCase(),role);
  }

  @Get('admin/monitor')
  @UseGuards(AdminAuthGuard)
  list(@Query('scope') scope?: string) {
    return monitor(this.db, scope !== 'all');
  }

  @Post('admin/monitor/:code/terminate')
  @UseGuards(AdminAuthGuard)
  stop(@Param('code') code: string, @Body() body: { confirmCode: string }) {
    if (body.confirmCode !== code) throw new ConflictException('请核对场次');
    return updatePresence(this.db, code.toUpperCase(), 'stop');
  }

  @Post('experiment/session/:code/presence')
  pulse(@Param('code') code: string, @Body() body: { participantId: string }) {
    return updatePresence(this.db, code.toUpperCase(), 'pulse', body.participantId);
  }

  @Post('experiment/session/:code/pre-formal-quit')
  quit(@Param('code') code: string, @Body() body: { participantId: string; confirmed: boolean }) {
    if (body.confirmed !== true) throw new ConflictException('请再次确认退出');
    return updatePresence(this.db, code.toUpperCase(), 'quit', body.participantId);
  }
}

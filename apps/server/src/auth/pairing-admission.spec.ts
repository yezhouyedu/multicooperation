import { AuthService } from './auth.service';

describe('pairing admission transaction', () => {
  it('uses a fresh post-lock snapshot and never borrows another connection for audit', async () => {
    const tx = {
      $executeRaw: jest.fn(),
      queueRound:{findUniqueOrThrow:jest.fn().mockResolvedValue({number:1})},
      experimentConfig:{findUnique:jest.fn().mockResolvedValue(null)},
      admission:{findMany:jest.fn().mockResolvedValue([{id:'a',round:1,runId:null,mode:'manual',sessionId:'s',participantId:'first',
        lastSeenAt:new Date(),confirmAt:new Date(Date.now()+300000)}]),findFirst:jest.fn(),create:jest.fn(({data})=>({...data,id:'b',version:1})),updateMany:jest.fn()},
      session: { findFirst: jest.fn().mockResolvedValue(null), findUniqueOrThrow:jest.fn().mockResolvedValue({ id: 's', status:'WAITING', code: 'CODE', pairings: [{ id: 'pair', participantAId: 'first', participantBId: null }] }), update: jest.fn() },
      participant: {findMany:jest.fn().mockResolvedValue([{id:'first'}]), update: jest.fn(), findUnique: jest.fn().mockResolvedValue({ id: 'second', isActive: true }) },
      financeConfig: { findUnique: jest.fn().mockResolvedValue(null) },
      pairing: { update: jest.fn() }, experimentEvent: { create: jest.fn(), createMany: jest.fn() },
    };
    const prisma = { participant: { findUnique: jest.fn().mockResolvedValue({ id: 'second', isActive: true }) }, session: { findFirst: jest.fn().mockResolvedValue(null) }, $transaction: jest.fn((fn, _options) => fn(tx)) };
    const audit = { record: jest.fn() };
    const service = new AuthService(prisma as never, audit as never, {} as never);
    jest.spyOn(service as any, 'initializeSessionData').mockResolvedValue(undefined);
    await service.login('TEST');
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(prisma.$transaction.mock.calls[0][1]).toMatchObject({ isolationLevel: 'ReadCommitted', maxWait: 30000 });
    expect(tx.experimentEvent.createMany.mock.calls[0][0].data).toHaveLength(2);
    expect(audit.record).not.toHaveBeenCalled();
  });
});

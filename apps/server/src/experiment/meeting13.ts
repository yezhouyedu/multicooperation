import {BadRequestException} from '@nestjs/common';
import {createHash} from 'node:crypto';
import type {Prisma} from '@prisma/client';
import {makePaper} from './block-paper';

// jsonb may reorder object keys; array order is part of the paper identity.
export const digest13 = (value: unknown) => createHash('sha256').update(JSON.stringify(value, (_, item) =>
  item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key,item[key]])) : item)).digest('hex');
const high = [4,12,19,27,34,42,49,57];
export const defaultPolicy = {
  continuous: {modal: high, ticker: Array.from({length:60},(_,i)=>i+1).filter(i=>!high.includes(i)), confirm:false},
  batch: {modal:[4], ticker:[38], confirm:true},
};
export function parsePolicy(value:unknown) {
  const policy = (value ?? defaultPolicy) as typeof defaultPolicy;
  for (const key of ['continuous','batch'] as const) {
    const rule = policy[key];
    if (!rule || !Array.isArray(rule.modal) || !Array.isArray(rule.ticker) || typeof rule.confirm !== 'boolean')
      throw new BadRequestException('提醒规则不完整');
    const orders = [...rule.modal,...rule.ticker];
    if (orders.some(i=>!Number.isInteger(i)||i<1||i>60) || new Set(orders).size!==orders.length)
      throw new BadRequestException('提醒题序须在1至60之间且不能重复');
  }
  const clean = ({modal,ticker,confirm}: typeof policy.batch) => ({modal,ticker,confirm});
  return {continuous:clean(policy.continuous),batch:clean(policy.batch)};
}

export async function loadBank(db:Pick<Prisma.TransactionClient,'sideTaskItem'>) {
  const items = await db.sideTaskItem.findMany({
    where:{isActive:true}, orderBy:{itemCode:'asc'},
    select:{id:true,itemCode:true,workSegment:true,skeletonType:true,narrativeSubtype:true,
      text:true,question:true,optionA:true,optionB:true,goldAnswer:true,poolType:true},
  });
  if(items.length!==900 || items.some(i=>!['A','B'].includes(i.goldAnswer??'')))
    throw new BadRequestException('需要完整的900题有效题库');
  return {items,bankHash:digest13(items.map(({id,...rest})=>rest))};
}

export function paper13(bank:Awaited<ReturnType<typeof loadBank>>,runId:string,seed:string,blockIndex:number,segmentIndex:number) {
  const {items,bankHash}=bank;
  const result=makePaper(items,seed,bankHash,blockIndex,segmentIndex);
  const slots=result.slots.map(({neutral,collab,shared})=>({neutral:neutral.itemCode,collab:collab.itemCode,shared}));
  if(result.ratio>0.01 || slots.length!==60 || slots.filter(x=>x.shared).length!==30 ||
     result.slots.some(s=>s.neutral.skeletonType!==s.collab.skeletonType) ||
     new Set(slots.map(x=>x.neutral)).size!==60 || new Set(slots.map(x=>x.collab)).size!==60)
    throw new BadRequestException(`区组${blockIndex}第${segmentIndex}段配题未通过`);
  return {runId,blockIndex,segmentIndex,seed:result.seed,algorithm:'pair13_v1',bankHash,slots,digest:digest13(slots)};
}

import { createHash } from 'node:crypto';
import type { SideTaskItem } from '@prisma/client';

type Item = Pick<SideTaskItem, 'itemCode'|'workSegment'|'text'|'question'|'optionA'|'optionB'|'skeletonType'|'narrativeSubtype'>;
const hash = (s:string) => createHash('sha256').update(s).digest('hex');
const cmp = (a:string,b:string) => a < b ? -1 : a > b ? 1 : 0;
export const chars = (q:Item) => [q.text,q.question,q.optionA,q.optionB].reduce((n,s)=>n+Array.from(s.trim()).length,0);
export function makePaper(bank:Item[], runSeed:string, bankHash:string, block:number, segment:number) {
  const seed=hash(['pair13_v1',runSeed,bankHash,block,segment].join('|'));
  const pool=bank.filter(q=>q.workSegment===segment);
  const neutral=pool.filter(q=>q.narrativeSubtype?.startsWith('N'));
  if(new Set(pool.map(q=>q.itemCode)).size!==pool.length || neutral.length<60 || pool.some(q=>!q.skeletonType)) throw Error('Invalid bank');
  const lengths=new Map(pool.map(q=>[q,chars(q)]));
  const len=(q:Item)=>lengths.get(q)!;
  const rank=(items:Item[],salt:string)=>items.map(q=>({q,k:hash(seed+'|'+salt+'|'+q.itemCode)})).sort((a,b)=>cmp(a.k,b.k)||cmp(a.q.itemCode,b.q.itemCode)).map(x=>x.q);
  function candidate(round:number){
    const coop=[1,2,3,4,5].flatMap(i=>rank(pool.filter(q=>q.narrativeSubtype?.startsWith('C'+i+'_')),String(round)).slice(0,6));
    if(coop.length!==30) throw Error('Insufficient C items');
    const left=new Set(neutral);
    const pairs=coop.map(c=>{
      const n=[...left].filter(x=>x.skeletonType===c.skeletonType).sort((a,b)=>Math.abs(len(a)-len(c))-Math.abs(len(b)-len(c))||cmp(a.itemCode,b.itemCode))[0];
      if(!n) throw Error('Type mismatch');
      left.delete(n);return {n,c};
    });
    let delta=pairs.reduce((s,p)=>s+len(p.n)-len(p.c),0);
    while(delta){
      let best=Math.abs(delta), change:{index:number;item:Item;diff:number}|undefined;
      pairs.forEach(({n},index)=>{for(const item of left){
        if(item.skeletonType!==n.skeletonType) continue;
        const diff=delta+len(item)-len(n);
        if(Math.abs(diff)<best){best=Math.abs(diff);change={index,item,diff};}
      }});
      if(!change){
        let swap:{i:number;item:Item;diff:number}|undefined;
        for(const [i,{c}] of pairs.entries()) for(const item of pool){
          if(item.narrativeSubtype!==c.narrativeSubtype || item.skeletonType!==c.skeletonType || pairs.some(x=>x.c===item)) continue;
          const diff=delta+len(c)-len(item);
          if(Math.abs(diff)<best){best=Math.abs(diff);swap={i,item,diff};}
        }
        if(!swap) break;
        pairs[swap.i].c=swap.item;delta=swap.diff;continue;
      }
      const {index,item,diff}=change;left.add(pairs[index].n);left.delete(item);pairs[index].n=item;delta=diff;
    }
    const gaps=pairs.map(({n,c})=>Math.abs(len(n)-len(c)));
    return {pairs,left,delta,total:gaps.reduce((a,b)=>a+b,0),peak:Math.max(...gaps),round};
  }
  const win=Array.from({length:256},(_,i)=>candidate(i)).sort((a,b)=>Math.abs(a.delta)-Math.abs(b.delta)||a.total-b.total||a.peak-b.peak||a.round-b.round)[0];
  const shared=rank([...win.left],'shared').slice(0,30);
  const byN=new Map(win.pairs.map(p=>[p.n,p.c]));
  const slots=rank([...byN.keys()],'order').flatMap((n,i)=>{
    const pair=[{neutral:n,collab:byN.get(n)!,shared:false},{neutral:shared[i],collab:shared[i],shared:true}];
    return parseInt(hash(seed+'|flip|'+i)[0],16)%2 ? pair.reverse():pair;
  });
  const count=slots.reduce((s,p)=>s+len(p.neutral),0);
  return {seed,slots,delta:win.delta,ratio:Math.abs(win.delta)/count,round:win.round};
}

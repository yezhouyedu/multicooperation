import { BadRequestException } from '@nestjs/common';

export function checkNormal48(value:unknown, unlocked:boolean) {
  const fail=():never=>{throw new BadRequestException('Invalid 48 draft');};
  if(!value || typeof value!=='object' || Array.isArray(value)) return fail();
  const draft=value as Record<string,unknown>;
  for(const key of ['opportunities','risks']){
    const rows=draft[key];
    if(!Array.isArray(rows) || rows.some(r=>typeof r?.text!=='string'||Array.from(r.text).length>20 ||
      !['','自有材料','A的任务结果','A的备注','A的材料'].includes(r.source) ||
      (!unlocked && r.source.startsWith('A')))) fail();
  }
  if('overallAssessment' in draft) fail();
  const normal=draft.normal48 as Record<string,Record<string,{selected:number[];zeroSelected:boolean}>>;
  if(!normal || Object.keys(normal).length!==3) fail();
  for(const direction of ['opportunity','risk']){
    const seen=new Set<number>();
    for(const key of ['own','mentioned','other']){
      const cell=normal[key]?.[direction];
      if(!cell || !Array.isArray(cell.selected)||typeof cell.zeroSelected!=='boolean' ||
        (cell.zeroSelected && cell.selected.length) || (!unlocked && key!=='own' && (cell.selected.length||cell.zeroSelected))) fail();
      for(const i of cell.selected){
        if(!Number.isInteger(i)||i<1||i>6) fail();
        const id=key==='own' && i!==1 ? -i : i;
        if(seen.has(id)) fail();
        seen.add(id);
      }
    }
  }
}

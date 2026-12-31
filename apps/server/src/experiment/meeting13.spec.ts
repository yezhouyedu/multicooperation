import {experimentConditionDefinition,MEETING13,PAPER_ORDER} from './experiment-conditions';
import {digest13,defaultPolicy,parsePolicy} from './meeting13';
import {checkNormal48} from './normal48';
import {ExperimentConditionAssignmentService} from './experiment-condition-assignment.service';
import {scheduleSnapshot} from './side-schedule';

function draft48(){
 const cell=()=>({selected:[] as number[],zeroSelected:false});
 const row=()=>({opportunity:cell(),risk:cell()});
 return {opportunities:[] as {text:string;source:string}[],risks:[],normal48:{own:row(),mentioned:row(),other:row()}};
}

describe('Meeting 13 frozen design',()=>{
 it('isolates old conditions and 60-item dispatch from formal40',()=>{
   const versions=PAPER_ORDER.map(code=>experimentConditionDefinition(code,MEETING13));
   expect(versions.map(v=>v.aiCondition)).toEqual(['NONE','BASIC','ADVANCED','NONE','BASIC','NONE','BASIC','ADVANCED','ADVANCED']);
   expect(versions.filter(v=>v.sideDispatchMode==='continuous').map(v=>v.condition)).toEqual(['A0','A1','A2']);
   expect(versions.filter(v=>v.narrativeGroup==='coop_narrative').map(v=>v.condition)).toEqual(['A8','A4','A5']);
   expect(experimentConditionDefinition('A5').sideDispatchMode).toBe('continuous');
   expect(scheduleSnapshot({sideSchedule:{version:'formal40_v2'}})?.version).toBe('formal40_v2');
   expect(scheduleSnapshot({sideSchedule:{version:'formal60_v3'}})?.version).toBe('formal60_v3');
 });
 it('preserves sequence identity through jsonb key reordering',()=>{
   expect(digest13([{a:1,b:2}])).toBe(digest13([{b:2,a:1}]));
   expect(digest13([1,2])).not.toBe(digest13([2,1]));
 });
 it('rejects duplicate, overlapping, fractional and malformed orders',()=>{
   for(const list of [[4],[1,1],[0],[61],[2.5],['3']]) expect(()=>parsePolicy({...defaultPolicy,batch:{...defaultPolicy.batch,ticker:list}})).toThrow();
   expect(parsePolicy(defaultPolicy).continuous.ticker).toHaveLength(52);
   expect(parsePolicy(defaultPolicy).batch.confirm).toBe(true);
 });
 it('does not allocate slots to an inactive or unknown design',async()=>{
   const service=new ExperimentConditionAssignmentService({} as never);
   for(const [status,designVersion] of [['CLOSED',MEETING13],['ACTIVE','future'],['ACTIVE',MEETING13]]){
     const findFirst=jest.fn();
     const tx={experimentRun:{findUnique:async()=>({designVersion,status})},experimentConditionSlot:{findUnique:async()=>null,findFirst}};
     await expect(service.claimNextSlot(tx as never,'r','s','code')).rejects.toThrow();
     expect(findFirst).not.toHaveBeenCalled();
   }
 });
 it('reuses only the original slot, without consuming a second one',async()=>{
   const service=new ExperimentConditionAssignmentService({} as never);
   const tx={experimentConditionSlot:{findUnique:async()=>({experimentRunId:'old'})}};
   await expect(service.claimNextSlot(tx as never,'other','s','code')).rejects.toThrow();
 });
});

describe('B 48 grid',()=>{
 it('distinguishes unanswered and explicit zero, blocks all four A fields before unlock',()=>{
   const d=draft48();checkNormal48(d,false);
   d.normal48.own.risk.zeroSelected=true;checkNormal48(d,false);
   for(const col of [d.normal48.other,d.normal48.mentioned])for(const cell of Object.values(col)){
     cell.zeroSelected=true;expect(()=>checkNormal48(d,false)).toThrow();checkNormal48(d,true);
     cell.selected=[2];expect(()=>checkNormal48(d,true)).toThrow();cell.zeroSelected=false;
     expect(()=>checkNormal48(d,false)).toThrow();cell.selected=[];
   }
 });
 it('prevents double use of material 1 but allows independent directions and different material sets',()=>{
   const d=draft48();d.normal48.own.risk.selected=[1,2];d.normal48.mentioned.opportunity.selected=[1];d.normal48.other.risk.selected=[2];checkNormal48(d,true);
   d.normal48.mentioned.risk.selected=[1];expect(()=>checkNormal48(d,true)).toThrow();
   d.normal48.mentioned.risk.selected=[2];expect(()=>checkNormal48(d,true)).toThrow();
 });
 it('checks codepoint length, sources and removed fields',()=>{
   const d=draft48();d.opportunities=[{text:'甲'.repeat(20),source:'自有材料'}];checkNormal48(d,false);
   d.opportunities[0].text+='乙';expect(()=>checkNormal48(d,true)).toThrow();
   d.opportunities[0]={text:'甲',source:'A的材料'};expect(()=>checkNormal48(d,false)).toThrow();checkNormal48(d,true);
   expect(()=>checkNormal48({...d,overallAssessment:'旧版'},true)).toThrow();
 });
});

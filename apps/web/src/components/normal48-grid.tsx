import { count48, toggle48, type Normal48 } from '@/lib/normal48';
import { meeting13 } from '@/content/meeting-13';

export function empty48(): Normal48 {
  const blank = () => ({selected:[],zeroSelected:false});
  const row = () => ({ opportunity:blank(),risk:blank() });
  return {own:row(),mentioned:row(),other:row()};
}
export function NormalGrid({state, disabled, access, change}:{
  state:Normal48;disabled:boolean;access:boolean;
  change:(result:ReturnType<typeof toggle48>)=>void;
}) {
  const t=meeting13['48C'];
  return <section className="space-y-3 text-[13px] leading-6">
    <h3 className="text-base font-bold">{t[61]}</h3>
    <p>{t[62]}</p>
    {[false,true].map(a=>{
      const keys=a ? ['mentioned','other'] as const : ['own'] as const;
      return <div key={String(a)} className="space-y-2">
        <strong>{t[a?73:63]}</strong>
        {a && <p>{t[74]}</p>}
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-center">
            <thead><tr>{t.slice(a?75:64,a?79:67).map(h=><th className="border border-[#dde1e7] bg-[#f5f7fa] p-2" key={h}>{h}</th>)}</tr></thead>
            <tbody>{(['opportunity','risk'] as const).map(dir=>{
              const counts=keys.map(k=>count48(state[k][dir]));
              const name=dir==='risk'?'普通风险':'普通机会';
              return <tr key={dir}><th className="border border-[#dde1e7] p-2">{name}</th>
                {keys.map((k,index)=><td key={k} className="border border-[#dde1e7] p-2">
                  <fieldset disabled={disabled || (a && !access)} className="flex flex-wrap gap-2 disabled:opacity-40"
                    aria-label={`${t[a?76+index:63]}${name}`}>
                    {[1,2,3,4,5,6,0].map(n=><label key={n} className="inline-flex items-center gap-1">
                      <input type="checkbox" checked={n===0?state[k][dir].zeroSelected:state[k][dir].selected.includes(n)}
                        onChange={()=>change(toggle48(state,k,dir,n,access,new Date().toISOString()))}/>
                      {n||'0项'}
                    </label>)}
                  </fieldset>
                </td>)}
                <td className="border border-[#dde1e7] p-2">{counts.includes(null)?'—':counts.reduce<number>((sum,v)=>sum+(v??0),0)}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>
      </div>;
    })}
    <p>{t[87]}</p>
  </section>;
}

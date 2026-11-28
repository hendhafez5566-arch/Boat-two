/** Workspace time is explicit; never interpret a company schedule in the browser timezone. */
export function validWorkspaceTimezone(value?:string):string{
  try{if(value){new Intl.DateTimeFormat('en',{timeZone:value});return value;}}catch{/* Missing/invalid setting falls back to UTC. */}
  return 'UTC';
}
export function workspaceSchedule(value:string,timezone:string):Date{
  const bad=()=>new Date(NaN);
  if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value))return bad();
  const target=new Date(value+':00Z');
  if(!Number.isFinite(target.getTime())||target.toISOString().slice(0,16)!==value)return bad();
  try{
    const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
    const wall=(n:number)=>{const parts=Object.fromEntries(fmt.formatToParts(n).map(p=>[p.type,p.value]));return parts.year+'-'+parts.month+'-'+parts.day+'T'+parts.hour+':'+parts.minute;};
    const offsets=new Set<number>(),stamp=target.getTime();
    for(const delta of [-2,-1,0,1,2]){
      const instant=stamp+delta*86400000;offsets.add(Date.parse(wall(instant)+':00Z')-instant);
    }
    const matches=[...offsets].map(offset=>stamp-offset).filter(n=>wall(n)===value);
    // A DST overlap or gap requires choosing another unambiguous wall time.
    return matches.length===1?new Date(matches[0]):bad();
  }catch{return bad();}
}

const path=require('path');const fs=require('fs');const Module=require('node:module');
const wd=path.resolve('apps/server'),stage=path.join(wd,'node_modules/.cache/m13-v1');
const req=Module.createRequire(path.join(wd,'package.json'));
const ts=req('typescript');
const {execFileSync}=require('child_process');
const baseline=process.argv.includes('--before');
const git=(...args)=>execFileSync('git',args,{encoding:'utf8',maxBuffer:8000000});
if(!baseline&&!process.argv.includes('--after'))throw Error('Choose --before or --after in the isolated historical fixture');
const original=Module._extensions['.js'];
Module._extensions['.js']=function(m,file){
 if(baseline&&file.startsWith(path.join(wd,'dist/src')+path.sep)) {
 const name=path.relative(wd,file).replaceAll('\\','/').replace(/^dist\//,'').replace(/\.js$/,'.ts');
 const text=git('show',`f891b95:apps/server/${name}`);
 return m._compile(ts.transpileModule(text,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,experimentalDecorators:true,emitDecoratorMetadata:true,esModuleInterop:true}}).outputText,file);
 }return original(m,file);
};
if(baseline)require.cache[req.resolve('@prisma/client')]={loaded:true,exports:require(path.join(stage,'client'))};
const file=path.resolve('scripts/verify-research-export.cjs');
let s=baseline?git('show','f891b95:scripts/verify-research-export.cjs'):fs.readFileSync(file,'utf8');
s=s.replace(/const database = .*\nconst url = .*/,"const database = 'mc13_history_1231';\nconst url = 'postgresql://postgres@127.0.0.1:15483/mc13_history_1231';").replace(/  execFileSync\('docker'.+\n  execFileSync\(process.execPath.+/,'');
if(!baseline||process.argv.includes('--reexport'))s=s.replace('  await seed();','').replace('  await verifySchedules(sessions);','').replace('  for(const s of sessions) await observe(s);','');
s=s.slice(0,s.indexOf('  const zip=await JSZip'))+`  fs.copyFileSync(job.archivePath,path.resolve('output/${baseline?'before':'after'}-m13.zip'));
console.log('legacy gate',job.status);
}\nrun().catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>db.$disconnect());`;
if(!s.includes('127.0.0.1:15483/mc13_history_1231')||s.includes('15436')||s.includes('migrate\x27,\x27deploy')||!s.includes('mc13_history_1231')||s.includes("execFileSync('docker'")) throw Error('scope');
// Only old columns enter this comparison. Do not serialize individual records to disk.
const aggregate = `SELECT count(*),md5(string_agg(to_jsonb(s)::text,chr(10) ORDER BY id)) FROM "ExperimentConditionSlot" s
 UNION ALL SELECT count(*),md5(string_agg((to_jsonb(s)-'policySnapshot'-'paperBankHash')::text,chr(10) ORDER BY id)) FROM "ExperimentRun" s
 UNION ALL SELECT count(*),md5(string_agg((to_jsonb(s)-'plannedReminderType'-'itemSnapshot'-'itemCharCount'-'slotRole')::text,chr(10) ORDER BY id)) FROM "SideTaskPlan" s;`;
function snapshot(){
 const values=execFileSync('docker',['exec','-i','mc13_isolated_1231','psql','-v','ON_ERROR_STOP=1','-U','postgres','-d','mc13_history_1231','-At'],{input:aggregate,encoding:'utf8'}).trim();
 const target=path.resolve('output/meeting13-legacy-columns.txt');
 if(baseline&&!process.argv.includes('--reexport'))fs.writeFileSync(target,values);
 else require('node:assert/strict').equal(values,fs.readFileSync(target,'utf8').trim().replaceAll('\r\n','\n'),'legacy columns changed');
}
if(!baseline)snapshot();
else s=s.replace("console.log('legacy gate',job.status);", "console.log('legacy gate',job.status);module.checkBaselineColumns();");
const test=new Module(file);test.checkBaselineColumns=snapshot;test.filename=file;test.paths=Module._nodeModulePaths(path.dirname(file));test._compile(s,file);

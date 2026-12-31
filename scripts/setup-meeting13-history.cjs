const fs=require('fs'),path=require('path'),{execFileSync}=require('child_process');
const wd=path.resolve('apps/server'), staging=path.join(wd,'node_modules/.cache/m13-v1');fs.mkdirSync(staging,{recursive:true});
const git=(...args)=>execFileSync('git',args,{encoding:'utf8',maxBuffer:8000000});
const paths=git('ls-tree','-r','--name-only','f891b95','apps/server/prisma','apps/server/src','apps/server/dist').trim().split('\n').filter(p=>/\.(ts|json|prisma|sql|toml)$/.test(p));
for(const name of paths.filter(p=>p.startsWith('apps/server/prisma/'))) {
  const target=path.join(staging,name.slice(12));fs.mkdirSync(path.dirname(target),{recursive:true});
  let text=git('show','f891b95:'+name);
  if(name.endsWith('.prisma')) text=text.replace('generator client {','generator client {\n  output = "../client"');fs.writeFileSync(target,text);
}
const url='postgresql://postgres@127.0.0.1:15483/mc13_history_1231';
process.env.DATABASE_URL=url;
if(!process.argv.includes('--create-empty-history')) throw Error('Requires --create-empty-history, a fresh disposable database and local container.');
execFileSync('docker',['exec','mc13_isolated_1231','createdb','-U','postgres','mc13_history_1231']);
const cli=path.join(wd,'node_modules/prisma/build/index.js');
for(const cmd of [['generate'],['migrate','deploy']])execFileSync(process.execPath,[cli,...cmd,'--schema','prisma/schema.prisma'],{cwd:staging,stdio:'inherit'});

const fs=require('node:fs'),path=require('node:path');
const {VideoLibrary,validId}=require('./library.cjs');
const {atomic}=require('./bulk-runner.cjs');
const inside=(base,file)=>{const relative=path.relative(base,file);return relative!==''&&relative!=='..'&&!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative);};
function rewrite(value,source,target){
 if(typeof value==='string')return value.toLowerCase().startsWith(source.toLowerCase()+path.sep)?path.join(target,value.slice(source.length+1)):value;
 if(Array.isArray(value))return value.map(v=>rewrite(v,source,target));
 if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,rewrite(v,source,target)]));
 return value;
}
class BulkLibrarySync{
 constructor(root,library){this.root=root;this.library=library;this.file=path.join(root,'bulk-library.json');this.state={outputs:[],imports:{}};try{this.state=JSON.parse(fs.readFileSync(this.file,'utf8'));}catch{} }
 async sync(){if(this.pending)return this.pending;this.pending=this.perform().finally(()=>{this.pending=null;});return this.pending;}
 async copyTree(source,target,base){
  if(!fs.existsSync(source))return;
  if(!inside(base,fs.realpathSync(source)))throw Error('Đường dẫn dữ liệu lô nằm ngoài dự án.');
  const stat=fs.lstatSync(source);if(stat.isSymbolicLink())throw Error('Không nhập liên kết tệp từ dự án hàng loạt.');
  if(stat.isDirectory()){await fs.promises.mkdir(target,{recursive:true});for(const name of await fs.promises.readdir(source)){if(name==='.downloads'||name.endsWith('.crdownload')||name.endsWith('.tmp')||name.endsWith('.part.mp4'))continue;await this.copyTree(path.join(source,name),path.join(target,name),base);}}
  else if(stat.isFile()){
   const dest=fs.existsSync(target)?fs.statSync(target):null;if(dest&&dest.size===stat.size&&dest.mtimeMs>=stat.mtimeMs)return;
   await fs.promises.mkdir(path.dirname(target),{recursive:true});
   if(path.extname(source)==='.json')atomic(target,rewrite(JSON.parse(await fs.promises.readFile(source,'utf8')),base,this.root));
   else await fs.promises.copyFile(source,target);
  }
 }
 async perform(){
  const warnings=[];let current;
  try{current=JSON.parse(fs.readFileSync(path.join(this.root,'bulk-production.json'),'utf8'));if(current.outputDirectory&&!this.state.outputs.includes(current.outputDirectory))this.state.outputs.push(current.outputDirectory);}catch{}
  let changed=false;
  for(const output of this.state.outputs){
   const runs=path.join(output,'runs');if(!fs.existsSync(runs))continue;
   for(const runId of fs.readdirSync(runs)){
    if(!validId(runId))continue;let run;try{run=JSON.parse(fs.readFileSync(path.join(runs,runId,'manifest.json'),'utf8'));}catch{continue;}
    for(const item of run.items||[]){
     // Never read a workspace while a bulk worker is writing it.
     if(!['completed','failed','skipped'].includes(item.status)||current?.id===run.id&&['running','checking','pausing'].includes(current.status))continue;
     try{
      if(!validId(item.id))continue;
      const source=path.join(runs,runId,'projects',item.id),workspace=path.join(source,'workspace.json');if(!fs.existsSync(workspace))continue;
      const state=JSON.parse(fs.readFileSync(workspace,'utf8')),id=state.activeProjectId;if(!validId(id))continue;
      const stamp=JSON.stringify([fs.statSync(workspace).mtimeMs,item.status,item.finishedAt]);const key=runId+':'+item.id;
      if(this.state.imports[key]?.stamp===stamp&&this.library.readProject(id))continue;
      const existing=this.library.index.projects[id];if(existing&&!existing.bulkSource)throw Error('Mã dự án trùng với dự án trong thư viện.');
      const actual=fs.realpathSync(source);
      await this.copyTree(path.join(source,'projects',id),path.join(this.root,'projects',id),actual);
      await this.copyTree(path.join(source,'references'),path.join(this.root,'references'),actual);
      const batches=path.join(source,'batches');if(fs.existsSync(batches))for(const batchId of fs.readdirSync(batches)){
       if(!validId(batchId))continue;const batch=JSON.parse(fs.readFileSync(path.join(batches,batchId,'manifest.json'),'utf8'));if(batch.projectId!==id)continue;
       atomic(path.join(this.root,'batches',batchId,'manifest.json'),rewrite(batch,source,this.root));
      }
      const mapped=rewrite(state,source,this.root);
      mapped.flowProfileLinks||={};mapped.flowProfileLinks[item.profileId]={flowProject:mapped.flowProject,flowProjectCreation:mapped.flowProjectCreation};
      // Invalidate cached snapshots after copying the isolated project's files.
      this.library.snapshotCache.delete(id);this.library.saveWorkspace(mapped);
      this.library.index.projects[id].bulkSource={runId,itemId:item.id,directory:source,profileId:item.profileId};this.library.write();
      this.state.imports[key]={id,stamp};changed=true;
     }catch(e){warnings.push(`${item.id}: ${e.message}`);}
    }
   }
  }
  if(changed||current?.outputDirectory)atomic(this.file,this.state);
  return warnings;
 }
}
module.exports={BulkLibrarySync,rewrite};

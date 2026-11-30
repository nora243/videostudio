// Recovery uses the saved pipeline stages. It refuses to create any new scenes.
const fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright-core');
const {BulkRuntime}=require('../src/bulk-runtime.cjs');
const {atomic}=require('../src/bulk-runner.cjs');
async function main(){
 const pointer=path.join(process.env.APPDATA,'video-studio/workspace/bulk-production.json');
 const run=JSON.parse(fs.readFileSync(pointer,'utf8'));
 if(!['paused','completed_with_errors'].includes(run.status))throw Error('Batch is active; stop before recovery.');
 const reportFile=path.resolve('.test-runtime/bulk-recovery-'+run.id+'.json');let results=[];try{results=JSON.parse(fs.readFileSync(reportFile,'utf8')).results||[];}catch{}
 const selected=process.argv.slice(2),jobs=run.items.filter(i=>i.status==='failed'&&(!selected.length||selected.includes(i.id)));let next=0;
 async function worker(){while(next<jobs.length){const item=jobs[next++];results=results.filter(r=>r.id!==item.id);let browser,runtime;
  try{
   const state=JSON.parse(fs.readFileSync(path.join(item.directory,'workspace.json'),'utf8'));
   if(!state.productionPipeline?.done.includes('videos'))throw Error('Refusing to run: video generation is not complete.');
   if(state.productionPipeline.done.includes('upscale'))browser={contexts:()=>[]};
   else{const port=fs.readFileSync(path.join(process.env.APPDATA,'video-studio/workspace/browser-profiles',item.profileId,'DevToolsActivePort'),'utf8').split(/\r?\n/)[0];browser=await chromium.connectOverCDP('http://127.0.0.1:'+port,{timeout:5000});}
   runtime=new BulkRuntime({root:item.directory,item,profile:{id:item.profileId},browser,executable:()=> 'C:/Program Files/Google/Chrome/Application/chrome.exe',recordBalance:()=>{},report:fields=>Object.assign(item,fields),log:(level,message,fields={})=>{if(level==='error'||fields.stage?.startsWith('pipeline.')||fields.stage?.startsWith('upscale.'))console.log(JSON.stringify({id:item.id,level,message,stage:fields.stage}));}});
   await runtime.reconcile();const output=await runtime.run();
   const final=path.join(item.directory,'final.mp4');fs.copyFileSync(output.output.file,final);
   const success=path.join(run.successDirectory,run.id+'-'+item.id);fs.mkdirSync(success,{recursive:true});fs.copyFileSync(final,path.join(success,'final.mp4'));
   atomic(path.join(success,'project.json'),{id:item.id,title:item.project.title,profileId:item.profileId,runId:run.id,completedAt:new Date().toISOString(),output:'final.mp4',warnings:output.warnings,metadata:output.output.metadata});
   results.push({id:item.id,status:'completed',output:final,successDirectory:success,metadata:output.output.metadata});
  }catch(e){results.push({id:item.id,status:'failed',error:e.message,errorCode:e.code});console.log(JSON.stringify(results.at(-1)));}
  finally{await runtime?.close({keepPages:results.at(-1)?.status==='failed'});if(browser?.close)await browser.close();atomic(reportFile,{runId:run.id,results});}
 }}
 await Promise.all([worker(),worker()]);console.log(JSON.stringify({reportFile,results}));
 if(results.some(r=>r.status==='failed'))process.exitCode=1;
}
main().catch(e=>{console.error(e);process.exitCode=1;});

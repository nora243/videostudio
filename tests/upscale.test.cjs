const{test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),os=require('os'),path=require('path');const{UpscaleRunner}=require('../src/upscale-runner.cjs'),{VideoLibrary}=require('../src/library.cjs'),{bestMedia}=require('../src/media-quality.cjs');
function fixture(t,download){const base=fs.mkdtempSync(path.join(os.tmpdir(),'studio-upscale-')),root=path.join(base,'workspace');fs.mkdirSync(root);t.after(()=>{const resolved=path.resolve(base);if(path.dirname(resolved)!==path.resolve(os.tmpdir())||!path.basename(resolved).startsWith('studio-upscale-'))throw Error('Invalid cleanup path');fs.rmSync(resolved,{recursive:true,force:true});});
 const state={activeProjectId:'project-a',project:{title:'Project A'},storyboard:{title:'A',scenes:[{id:1},{id:2}]}};for(let i=1;i<=2;i++){const batch={id:'batch-'+i,projectId:'project-a',projectUrl:'https://flow.google.com/project/test',createdAt:'2026-10-28',status:'completed',jobs:[{id:'job-'+i,sceneId:i,status:'downloaded',assetId:'asset-'+i,projectUrl:'https://flow.google.com/project/test',file:path.join(root,'original-'+i+'.mp4'),metadata:{width:720,height:1280,duration:8},configuration:{resolution:'720p',duration:8}}]};fs.writeFileSync(batch.jobs[0].file,'original-'+i);const directory=path.join(root,'batches',batch.id);fs.mkdirSync(directory,{recursive:true});fs.writeFileSync(path.join(directory,'manifest.json'),JSON.stringify(batch));if(i===2)state.flowBatch=batch;}
 const library=new VideoLibrary(root);library.bootstrap(state);const calls=[],logs=[];let runner;
 const adapter={download1080:async(page,job,file,persist,report)=>{calls.push(job.id);if(download)return download({job,file,persist,report,runner});fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,'valid-high-quality');job.renditions={'1080p':{file,metadata:{width:1080,height:1920,duration:8},downloadedAt:'now'}};job.upscale={status:'completed'};await persist();}};
 runner=new UpscaleRunner({root,state,library,getPage:async()=>({}),getAdapter:()=>adapter,persist:()=>library.saveWorkspace(state),log:(...args)=>logs.push(args)});return{base,root,state,library,runner,calls,logs};}
test('bulk 1080 downloads run sequentially across project history and skip existing high quality',async t=>{const f=fixture(t);f.runner.start({projectId:'project-a'});assert.equal(f.runner.queue.items.length,2);await f.runner.run();assert.deepEqual(f.calls,['job-1','job-2']);assert.equal(f.runner.queue.status,'completed');const p=f.library.list().projects[0];for(const scene of p.scenes){const version=scene.versions[0];assert.equal(version.has1080,true);assert.equal(version.metadata.width,1080);assert.ok(f.library.findVersion('project-a',version.batchId,version.jobId).file.endsWith('-1080p.mp4'));}assert.equal(fs.readFileSync(path.join(f.root,'original-1.mp4'),'utf8'),'original-1');f.runner.start({projectId:'project-a'});assert.equal(f.runner.queue.items.length,0);assert.equal(f.runner.queue.skipped,2);await f.runner.run();assert.equal(f.calls.length,2);});
test('failure preserves original, logs scene and continues; ambiguous request is not bulk retried',async t=>{const f=fixture(t,async({job,persist})=>{job.upscale={status:'waiting',requestedAt:'now'};await persist();throw Error('Flow download timed out');});f.runner.start({projectId:'project-a'});await f.runner.run();assert.equal(f.runner.queue.status,'completed_with_errors');assert.equal(f.calls.length,2);assert.ok(f.logs.some(e=>e[0]==='error'&&e[2].sceneId===1));const p=f.library.list().projects[0];assert.ok(p.scenes.every(s=>s.versions[0].available&&!s.versions[0].has1080));f.runner.start({projectId:'project-a'});assert.equal(f.runner.queue.items.length,0);f.runner.start({projectId:'project-a',sceneId:1});assert.equal(f.runner.queue.items.length,1);});
test('restart marks running requests interrupted and does not automatically reissue them',t=>{const f=fixture(t);f.runner.start({projectId:'project-a'});f.runner.queue.status='running';f.runner.queue.items[0].status='running';f.runner.save();const reopened=new UpscaleRunner({root:f.root,state:f.state,library:f.library});assert.equal(reopened.queue.status,'paused');assert.equal(reopened.queue.items[0].status,'interrupted');assert.equal(f.calls.length,0);});
test('highest valid local rendition is selected; missing/outside-root quality safely falls back',t=>{const f=fixture(t),job=f.state.flowBatch.jobs[0],high=path.join(f.root,'high.mp4');fs.writeFileSync(high,'1080');job.renditions={'1080p':{file:high,metadata:{width:1080,height:1920}}};assert.equal(bestMedia(job,f.root).file,high);fs.unlinkSync(high);assert.equal(bestMedia(job,f.root).file,job.file);const outside=path.join(f.base,'outside.mp4');fs.writeFileSync(outside,'outside');job.renditions['1080p'].file=outside;assert.equal(bestMedia(job,f.root).file,job.file);});
test('rejects a mislabeled 720p download, duration mismatch and wrong orientation before promotion',t=>{const f=fixture(t),file=path.join(f.root,'check.mp4'),job=f.state.flowBatch.jobs[0],{inspect1080}=require('../src/media-quality.cjs');
 const box=(type,payload)=>{const h=Buffer.alloc(8);h.writeUInt32BE(8+payload.length);h.write(type,4);return Buffer.concat([h,payload]);};const write=(width,height,duration)=>{const mvhd=Buffer.alloc(100),tkhd=Buffer.alloc(84);mvhd.writeUInt32BE(1000,12);mvhd.writeUInt32BE(duration*1000,16);tkhd.writeUInt32BE(width*65536,76);tkhd.writeUInt32BE(height*65536,80);fs.writeFileSync(file,Buffer.concat([box('ftyp',Buffer.alloc(16)),box('moov',Buffer.concat([box('mvhd',mvhd),box('trak',box('tkhd',tkhd))])),box('mdat',Buffer.alloc(2000))]));};
 write(1080,1920,8);assert.equal(inspect1080(file,job).width,1080);write(720,1280,8);assert.throws(()=>inspect1080(file,job),/1080p/);write(1080,1920,16);assert.throws(()=>inspect1080(file,job),/thời lượng/);write(1920,1080,8);assert.throws(()=>inspect1080(file,job),/tỷ lệ/);assert.ok(!job.renditions);
});

test('1080p downloads reconnect through each job owning browser profile',async t=>{const f=fixture(t),opened=[];f.state.flowBatch.profileId='account-b';f.state.flowBatch.jobs[0].profileId='account-b';f.runner.getPage=async(url,profileId)=>{opened.push({url,profileId});return{};};f.runner.start({projectId:'project-a',sceneId:2});await f.runner.run();assert.equal(opened[0].profileId,'account-b');assert.equal(f.runner.queue.items[0].status,'downloaded');});
test('pause interrupts current wait and leaves later scenes unsent',async t=>{
 const f=fixture(t);f.runner.getAdapter=()=>({download1080:async(_p,job,_file,save,_report,timeout,{shouldStop})=>{
 assert.equal(timeout,120000);job.upscale={status:'waiting',requestedAt:'now'};await save();f.runner.pause();assert.equal(shouldStop(),true);throw Error('Paused');
 }});f.runner.start({projectId:'project-a'});await f.runner.run();assert.equal(f.runner.busy,false);assert.equal(f.runner.queue.status,'paused');assert.equal(f.runner.queue.items[0].status,'interrupted');assert.equal(f.runner.queue.items[1].status,'queued');
});

test('360p video upscales to 720p and validates correctly',async t=>{
 const f=fixture(t,async({job,file,persist})=>{
   fs.mkdirSync(path.dirname(file),{recursive:true});
   fs.writeFileSync(file,'valid-720p');
   job.renditions={'720p':{file,metadata:{width:720,height:1280,duration:8},downloadedAt:'now'}};
   job.upscale={status:'completed',targetResolution:'720p'};
   await persist();
 });
 const b=f.state.flowBatch;
 b.jobs[0].configuration.resolution='360p';
 b.jobs[0].metadata={width:360,height:640,duration:8};
 const directory=path.join(f.root,'batches',b.id);
 fs.writeFileSync(path.join(directory,'manifest.json'),JSON.stringify(b));
 f.library.bootstrap(f.state);

 f.runner.start({projectId:'project-a',sceneId:b.jobs[0].sceneId});
 assert.equal(f.runner.queue.items.length,1);
 await f.runner.run();
 assert.equal(f.runner.queue.status,'completed');
 const project=f.library.list().projects[0];
 const scene1=project.scenes.find(s=>s.id===b.jobs[0].sceneId);
 assert.equal(scene1.versions[0].hasUpscale,true);
 assert.ok(f.library.findVersion('project-a',b.id,b.jobs[0].id).file.endsWith('-720p.mp4'));
});

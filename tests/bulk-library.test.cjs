const{test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const{VideoLibrary}=require('../src/library.cjs'),{BulkLibrarySync}=require('../src/bulk-library.cjs'),{atomic}=require('../src/bulk-runner.cjs');
function fixture(t){const base=fs.mkdtempSync(path.join(os.tmpdir(),'vs-bulk-library-'));t.after(()=>fs.rmSync(base,{recursive:true,force:true}));const root=path.join(base,'main'),output=path.join(base,'output'),source=path.join(output,'runs','run-1','projects','topic-1');fs.mkdirSync(root,{recursive:true});
 const clip=path.join(source,'projects','project-1','videos','clip.mp4'),final=path.join(source,'projects','project-1','postproduction','final.mp4');for(const file of [clip,final]){fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,'mp4 bytes');}
 const batch={id:'batch-1',projectId:'project-1',jobs:[{id:'job-1',sceneId:1,status:'downloaded',file:clip,metadata:{width:1080,height:1920,duration:8},scene:{id:1}}]};
 const state={activeProjectId:'project-1',project:{title:'Bulk project'},storyboard:{scenes:[{id:1,description_vi:'Scene'}]},flowBatch:batch,flowProject:{url:'https://flow.google.com/project/one',profileId:'account-1'},productionPipeline:{status:'completed',output:{file:final}}};
 atomic(path.join(source,'workspace.json'),state);atomic(path.join(source,'projects','project-1','project.json'),{id:'project-1',...state});atomic(path.join(source,'batches','batch-1','manifest.json'),batch);
 const run={id:'run-1',outputDirectory:output,status:'completed',items:[{id:'topic-1',status:'completed',profileId:'account-1'}]};atomic(path.join(output,'runs','run-1','manifest.json'),run);atomic(path.join(root,'bulk-production.json'),run);
 return{root,output,source,run};}
test('previous bulk projects import clips, final output and ownership; subsequent sync preserves library edits',async t=>{
 const f=fixture(t),library=new VideoLibrary(f.root),sync=new BulkLibrarySync(f.root,library);assert.deepEqual(await sync.sync(),[]);
 const project=library.list().projects[0];assert.equal(project.name,'Bulk project');assert.equal(project.stats.ready,1);assert.equal(project.hasFinal,true);
 const video=library.findVersion('project-1','batch-1','job-1');assert.ok(video.file.startsWith(f.root));assert.equal(fs.readFileSync(video.file,'utf8'),'mp4 bytes');
 const restored=library.restore('project-1');assert.ok(restored.productionPipeline.output.file.startsWith(f.root));assert.equal(restored.flowProfileLinks['account-1'].flowProject.profileId,'account-1');
 library.update('project-1',{name:'My title',favorite:true});assert.deepEqual(await sync.sync(),[]);assert.equal(library.list().projects[0].name,'My title');
 // The catalog remembers old output roots after the next batch moves elsewhere.
 atomic(path.join(f.root,'bulk-production.json'),{outputDirectory:path.join(f.root,'other')});const fresh=new BulkLibrarySync(f.root,new VideoLibrary(f.root));assert.deepEqual(await fresh.sync(),[]);assert.ok(fresh.state.outputs.includes(f.output));
});
test('active bulk workspaces are not copied while workers are writing them',async t=>{
 const f=fixture(t);atomic(path.join(f.root,'bulk-production.json'),{...f.run,status:'running'});const library=new VideoLibrary(f.root);await new BulkLibrarySync(f.root,library).sync();assert.equal(library.list().projects.length,0);
});

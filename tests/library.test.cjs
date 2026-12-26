const{test}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');const{VideoLibrary}=require('../src/library.cjs');
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'studio-library-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));const library=new VideoLibrary(root);return{root,library};}
function batch(root,{id,projectId,url='https://flow.google.com/project/one',title='Same title',scene=1,file=true,created='2026-10-28T01:00:00Z'}){
 const directory=path.join(root,'batches',id);fs.mkdirSync(directory,{recursive:true});const video=path.join(directory,'video.mp4');if(file)fs.writeFileSync(video,'video data');
 const value={id,projectId,projectUrl:url,title,createdAt:created,spent:6,status:'completed',options:{resolution:'360p',ratio:'16:9'},jobs:[{id:'job-'+id,sceneId:scene,status:'downloaded',file:video,scene:{id:scene,description_vi:'Scene '+scene,video_prompt_en:'Prompt '+id},metadata:{duration:8,width:640,height:360},downloadedAt:created}]};fs.writeFileSync(path.join(directory,'manifest.json'),JSON.stringify(value));return value;
}
test('groups all historical batches by stable project and each scene by version',t=>{const{root,library}=fixture(t);batch(root,{id:'old',projectId:'p1'});batch(root,{id:'new',projectId:'p1',created:'2026-10-28T02:00:00Z'});batch(root,{id:'other',projectId:'p2'});const result=library.list();assert.equal(result.projects.length,2);const p=result.projects.find(p=>p.id==='p1');assert.equal(p.scenes.length,1);assert.equal(p.scenes[0].versions.length,2);assert.equal(p.scenes[0].preferredId,'new:job-new');});
test('migrates legacy batches using Flow project identity, never project name',t=>{const{root,library}=fixture(t);batch(root,{id:'one'});batch(root,{id:'two'});batch(root,{id:'different',url:'https://flow.google.com/project/two'});assert.equal(library.list().projects.length,2);assert.equal(library.list().projects.find(p=>p.batches.length===2).scenes[0].versions.length,2);});
test('persists preferred versions, project names, notes and reversible archive',t=>{const{root,library}=fixture(t);batch(root,{id:'one',projectId:'p1'});batch(root,{id:'two',projectId:'p1',created:'2026-10-28T02:00:00Z'});library.prefer('p1',1,'one:job-one');library.update('p1',{name:'Renamed',notes:'Production notes',favorite:true,archived:true});const reopened=new VideoLibrary(root).list().projects[0];assert.equal(reopened.name,'Renamed');assert.equal(reopened.notes,'Production notes');assert.equal(reopened.scenes[0].preferredId,'one:job-one');assert.equal(reopened.archived,true);library.update('p1',{archived:false});assert.equal(library.list().projects[0].archived,false);});
test('detects missing files and refuses using missing or outside-root media',t=>{const{root,library}=fixture(t);batch(root,{id:'missing',projectId:'p1',file:false});const p=library.list().projects[0];assert.equal(p.stats.missing,1);assert.equal(p.stats.ready,0);assert.throws(()=>library.prefer('p1',1,'missing:job-missing'),/file/);const outside=path.join(os.tmpdir(),'outside-studio-'+Date.now()+'.mp4');fs.writeFileSync(outside,'video');t.after(()=>fs.rmSync(outside,{force:true}));assert.throws(()=>library.safeFile(outside),/thuộc/);});
test('preserves all project snapshots when changing active project',t=>{const{library}=fixture(t);const state={project:{title:'Project A'},storyboard:{title:'A',scenes:[{id:1}]}};library.bootstrap(state);const first=state.activeProjectId;state.activeProjectId='p2';state.project={title:'Project B'};state.storyboard=null;library.saveWorkspace(state);assert.equal(library.restore(first).project.title,'Project A');assert.equal(library.restore(first).storyboard.scenes.length,1);assert.equal(library.restore('p2').storyboard,null);});
test('reports corrupt manifests and preserves corrupt catalog instead of overwriting it',t=>{const{root,library}=fixture(t);fs.mkdirSync(path.join(root,'batches','broken'),{recursive:true});fs.writeFileSync(path.join(root,'batches','broken','manifest.json'),'{bad');assert.equal(library.list().warnings.length,1);fs.writeFileSync(path.join(root,'library.json'),'{bad index');const broken=new VideoLibrary(root);broken.bootstrap({project:{title:'New'}});assert.equal(fs.readFileSync(path.join(root,'library.json'),'utf8'),'{bad index');assert.equal(broken.list().warnings.length,2);});
test('exposes canonical file paths for available versions and final pipeline output',t=>{
 const{root,library}=fixture(t);
 const available=batch(root,{id:'avail',projectId:'p1',scene:1,file:true});
 batch(root,{id:'gone',projectId:'p1',scene:2,file:false});
 const finalVideo=path.join(root,'projects','p1','final.mp4');
 fs.mkdirSync(path.dirname(finalVideo),{recursive:true});
 fs.writeFileSync(finalVideo,'final video data');
 fs.writeFileSync(path.join(root,'projects','p1','project.json'),JSON.stringify({id:'p1',productionPipeline:{status:'completed',output:{file:finalVideo}}}));
 const p=library.list().projects.find(item=>item.id==='p1');
 assert.equal(p.scenes.find(s=>s.id===1).versions[0].file,fs.realpathSync(available.jobs[0].file));
 assert.equal(p.scenes.find(s=>s.id===2).versions[0].file,null);
 assert.equal(p.hasFinal,true);
 assert.equal(p.finalFile,fs.realpathSync(finalVideo));
});
test('project library does not embed video players and opens files via OS player IPC',()=>{
 const srcDir=path.join(__dirname,'..','src');
 const libraryJs=fs.readFileSync(path.join(srcDir,'library.js'),'utf8');
 const indexHtml=fs.readFileSync(path.join(srcDir,'index.html'),'utf8');
 const preloadCjs=fs.readFileSync(path.join(srcDir,'preload.cjs'),'utf8');
 const mainCjs=fs.readFileSync(path.join(srcDir,'main.cjs'),'utf8');
 assert.doesNotMatch(libraryJs,/createElement\(['"]video['"]\)/);
 assert.doesNotMatch(libraryJs,/studio-media:\/\/video\//);
 assert.doesNotMatch(libraryJs,/preview-video/);
 const librarySection=indexHtml.slice(indexHtml.indexOf('<section id="library-section"'),indexHtml.indexOf('</section>',indexHtml.indexOf('<section id="library-section"')));
 assert.ok(librarySection.length>0);
 assert.doesNotMatch(librarySection,/<video\b/i);
 assert.doesNotMatch(librarySection,/library-preview/);
 assert.match(preloadCjs,/libraryPlay:\s*data\s*=>\s*ipcRenderer\.invoke\(['"]library-play['"],\s*data\)/);
 assert.match(mainCjs,/handle\(['"]library-play['"],[\s\S]*?shell\.openPath\(file\)/);
 assert.match(mainCjs,/handle\(['"]library-output['"],[\s\S]*?shell\.openPath\(file\)/);
});

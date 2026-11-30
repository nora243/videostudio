const{test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const{BulkRunner,atomic}=require('../src/bulk-runner.cjs');
function mp4(file){const box=(type,data)=>{const h=Buffer.alloc(8);h.writeUInt32BE(data.length+8);h.write(type,4);return Buffer.concat([h,data]);},mvhd=Buffer.alloc(100),tkhd=Buffer.alloc(84);mvhd.writeUInt32BE(1000,12);mvhd.writeUInt32BE(8000,16);tkhd.writeUInt32BE(1080*65536,76);tkhd.writeUInt32BE(1920*65536,80);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,Buffer.concat([box('ftyp',Buffer.alloc(16)),box('moov',Buffer.concat([box('mvhd',mvhd),box('trak',box('tkhd',tkhd))])),box('mdat',Buffer.alloc(2048))]));}
test('startup adopts verified final outputs published before the queue status was saved',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'vs-published-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const directory=path.join(root,'run'),itemDir=path.join(directory,'projects','episode'),successDirectory=path.join(root,'successful'),success=path.join(successDirectory,'run-episode');
 mp4(path.join(itemDir,'final.mp4'));mp4(path.join(success,'final.mp4'));
 const done=['script','videos','upscale','cleanup','merge'];atomic(path.join(itemDir,'workspace.json'),{productionPipeline:{status:'completed',done}});
 atomic(path.join(success,'project.json'),{id:'episode',runId:'wrong-run'});
 atomic(path.join(root,'bulk-production.json'),{id:'run',directory,successDirectory,status:'completed_with_errors',items:[{id:'episode',directory:itemDir,project:{title:'Episode'},status:'failed',error:'old error'}]});
 const options={root,getProfiles:()=>{throw Error('No browser needed');},createRuntime:()=>{throw Error('No new pipeline needed');}};
 assert.equal(new BulkRunner(options).run.items[0].status,'failed');
 atomic(path.join(success,'project.json'),{id:'episode',runId:'run',completedAt:new Date().toISOString()});
 const restored=new BulkRunner(options);assert.equal(restored.run.status,'completed');assert.equal(restored.run.items[0].error,undefined);assert.deepEqual(restored.run.items[0].done,done);assert.equal(JSON.parse(fs.readFileSync(path.join(root,'bulk-production.json'),'utf8')).status,'completed');
});

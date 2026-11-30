const { test }=require('node:test');
const assert=require('node:assert/strict');
const flow=require('../src/flow.cjs');
test('requires explicit project, supported settings, duration and non-ambiguous costs',()=>{
 assert.equal(flow.projectUrl('https://flow.google.com/project/abc-123?x=1'),'https://flow.google.com/project/abc-123');
 assert.throws(()=>flow.projectUrl('https://flow.google.com/'),/dự án/);
 assert.throws(()=>flow.validateOptions({resolution:'720p',ratio:'1:1',budget:12}),/16:9/);
 assert.throws(()=>flow.compilePrompt({duration_seconds:12,video_prompt_en:'test'}),/thời lượng/);
 assert.equal(flow.validateOptions({resolution:'360p',ratio:'9:16'}).model,'Omni 1.2 Flash');
 assert.equal(flow.validateOptions({resolution:'720p',ratio:'16:9',model:'Omni 1.1 Flash'}).model,'Omni 1.1 Flash');
 assert.match(flow.compilePrompt({duration_seconds:3,video_prompt_en:'test'},[],null,'Omni 1.2 Flash'),/test/);
 assert.match(flow.compilePrompt({duration_seconds:15,video_prompt_en:'test'},[],null,'Omni 1.2 Flash'),/test/);
 assert.throws(()=>flow.compilePrompt({duration_seconds:2,video_prompt_en:'test'},[],null,'Omni 1.2 Flash'),/thời lượng/);
 assert.throws(()=>flow.compilePrompt({duration_seconds:16,video_prompt_en:'test'},[],null,'Omni 1.2 Flash'),/thời lượng/);
 assert.throws(()=>flow.compilePrompt({duration_seconds:5,video_prompt_en:'test'},[],null,'Omni 1.1 Flash'),/thời lượng/);
 assert.equal(flow.parseCost('Quá trình tạo sẽ tốn 6 tín dụng'),6);
 assert.equal(flow.parseCost('Generation will cost 12 credits'),12);
 assert.throws(()=>flow.parseCost('Quá trình tạo sẽ tốn 6 tín dụng\nQuá trình tạo sẽ tốn 12 tín dụng'),/chi phí/);
});
test('configure disables agent mode via current switch or legacy chip locator',async()=>{
 let agentPressed='true',seenSelector='';
 const control=(checked='true')=>({isVisible:async()=>true,waitFor:async()=>{},count:async()=>1,getAttribute:async()=>checked,click:async()=>{},innerText:async()=>'Omni 1.2 Flash',filter(){return this;}});
 const agentLocator={first(){return this;},getAttribute:async()=>agentPressed,click:async()=>{agentPressed='false';}};
 const page={
  url:()=>'https://flow.google.com/project/abc-123',
  keyboard:{press:async()=>{}},
  evaluate:async()=>{},
  locator:selector=>{
   if(selector.includes('agent-mode')){seenSelector=selector;return agentLocator;}
   if(selector==='body')return {innerText:async()=>'Quá trình tạo sẽ tốn 24 tín dụng'};
   if(selector.includes('flow-duration-slider'))return {isVisible:async()=>true};
   return {first:()=>({isVisible:async()=>false})};
  },
  getByRole:(_role,{name})=>{
   if(/Đóng bảng/.test(name.source))return {isVisible:async()=>false};
   if(/Chọn nhóm mô hình/.test(name.source))return control();
   return control('true');
  }
 };
 const cost=await flow.configure(page,{resolution:'720p',ratio:'9:16',model:'Omni 1.2 Flash'},8);
 assert.equal(cost,24);
 assert.equal(agentPressed,'false');
 assert.match(seenSelector,/flow-agent-mode-switch button\[aria-pressed\]/);
 assert.match(seenSelector,/button\.agent-mode-chip/);
});

test('collect detects policy-blocked failure immediately without blind UI retries and surfaces it on read-only timeout',async()=>{
 const policyText='warning\nKhông thành công\nLượt tạo này có thể vi phạm các chính sách của chúng tôi.\nBạn sẽ được hoàn tiền.';
 assert.equal(flow.isPolicyBlocked(policyText),true);
 assert.equal(flow.isPolicyBlocked('Violates content policy'),true);
 assert.equal(flow.isPolicyBlocked('Network error'),false);

 let persistCalls=0,buttonClicks=0;
 const page={
  url:()=>'https://flow.google.com/project/abc-123',
  locator:selector=>{
   if(selector==='flow-grid-tile-container'){
    return {evaluateAll:async()=>[{source:'',index:0,key:'tile-1',title:'failed',failed:true,failureText:policyText,video:false,resolution:''}]};
   }
   return {locator:()=>({evaluateAll:async()=>[{index:0,label:'retry'}],nth:()=>({click:async()=>{buttonClicks++;}})})};
  }
 };
 const job={id:'job-1',sceneId:4,projectUrl:'https://flow.google.com/project/abc-123',submittedAt:new Date().toISOString(),generationWaitStartedAt:new Date().toISOString(),baseline:[]};
 await assert.rejects(()=>flow.collect(page,job,async()=>{persistCalls++;},5000),/vi phạm chính sách nội dung/);
 assert.equal(buttonClicks,0);
 assert.equal(job.policyBlocked,true);
 assert.equal(job.lastFlowError,policyText);
 assert.ok(persistCalls>=1);

 const emptyPage={url:()=>'https://flow.google.com/project/abc-123',locator:()=>({evaluateAll:async()=>[]})};
 await assert.rejects(()=>flow.collect(emptyPage,job,async()=>{},20,()=>{},{readOnly:true}),/vi phạm chính sách nội dung/);
});

test('rebindRotatedAsbAsset safely updates a rotated asb ID only when uniquely matched',async()=>{
 const baseJob={id:'j1',sceneId:1,assetId:'asb:OLDTOKEN_12345678901234567890',prompt:'Scene 1 prompt',configuration:{model:'Omni 1.2 Flash',ratio:'9:16',resolution:'720p',duration:7}};
 const assets=[
  {id:'asb:NEWTOKEN_A',video:true,failed:false},
  {id:'asb:NEWTOKEN_B',video:true,failed:false},
  {id:'asb:IMGTOKEN',video:false,failed:false}
 ];

 // 1. Unique match updates job.assetId and persists
 let persisted=0;
 const job1=structuredClone(baseJob);
 const ok1=await flow.rebindRotatedAsbAsset({},job1,assets,async()=>{persisted++;},()=>{},()=>{},async(_p,_j,a)=>a.id==='asb:NEWTOKEN_B');
 assert.equal(ok1,true);
 assert.equal(job1.assetId,'asb:NEWTOKEN_B');
 assert.equal(persisted,1);

 // 2. Multiple matches throw and leave job.assetId unchanged
 const job2=structuredClone(baseJob);
 await assert.rejects(
  ()=>flow.rebindRotatedAsbAsset({},job2,assets,async()=>{persisted++;},()=>{},()=>{},async()=>true),
  /nhiều video cùng prompt/
 );
 assert.equal(job2.assetId,baseJob.assetId);

 // 3. Zero matches return false
 const job3=structuredClone(baseJob);
 const ok3=await flow.rebindRotatedAsbAsset({},job3,assets,async()=>{persisted++;},()=>{},()=>{},async()=>false);
 assert.equal(ok3,false);
 assert.equal(job3.assetId,baseJob.assetId);

 // 4. Canonical non-asb ID is never rebound
 const job4={...structuredClone(baseJob),assetId:'canonical-video-id-123'};
 const ok4=await flow.rebindRotatedAsbAsset({},job4,assets,async()=>{persisted++;},()=>{},()=>{},async()=>true);
 assert.equal(ok4,false);
 assert.equal(job4.assetId,'canonical-video-id-123');
});

const {chromium}=require('playwright-core'),fs=require('node:fs'),assert=require('node:assert/strict');
const {clearFlowEditor}=require('../src/flow-editor.cjs');
(async()=>{
 const executablePath=['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
 const browser=await chromium.launch({executablePath,headless:true});
 try{
  const pages=await Promise.all([browser.newPage(),browser.newPage()]);
  await Promise.all(pages.map(async(page,i)=>{
   await page.setContent('<input id="other" value="Keep this draft"><div class="ProseMirror" role="textbox" contenteditable="true"><p>Old prompt '+i+' <span class="mention-chip" contenteditable="false">Voice</span></p></div>');
   await page.locator('#other').focus();
   for(let n=0;n<5;n++){await clearFlowEditor(page);await page.keyboard.insertText('New prompt '+i);assert.equal(await page.locator('.ProseMirror').innerText(),'New prompt '+i);}
   assert.equal(await page.locator('#other').inputValue(),'Keep this draft');assert.equal(await page.locator('.mention-chip').count(),0);
  }));
  console.log('Flow editor verified: simultaneous tabs, stale focus, inline chips removed, exact replacement, unrelated drafts preserved. No Flow requests sent.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

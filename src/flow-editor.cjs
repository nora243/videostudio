const selector='.ProseMirror[role="textbox"]';
async function clearFlowEditor(page){
 const input=page.locator(selector);
 for(let attempt=0;attempt<3;attempt++){
  // Chrome tabs run concurrently. Establish the selection in this editor itself
  // rather than relying on Ctrl+A and whichever element currently has focus.
  await input.evaluate(element=>{element.focus();const selection=window.getSelection(),range=document.createRange();range.selectNodeContents(element);selection.removeAllRanges();selection.addRange(range);});
  await input.press('Backspace');
  try{await page.waitForFunction(selector=>{const e=document.querySelector(selector);return e&&!e.innerText.replace(/[\u200B-\u200D\uFEFF]/g,'').trim()&&!e.querySelector('.mention-chip');},selector,{timeout:1500});return input;}catch(e){if(e.name!=='TimeoutError')throw e;}
 }
 throw Error('Chưa xóa được bản nháp trong ô nhập Flow sau 3 lượt. Chưa gửi tạo video.');
}
module.exports={clearFlowEditor};

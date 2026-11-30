(()=>{
const $=id=>document.getElementById(id);let latest=null,starting=false;
const group=document.createElement('div');group.className='screen-head-actions';group.innerHTML='<button id="upscale-all" class="secondary">Tải 1080p tất cả cảnh</button><button id="upscale-pause" class="secondary" hidden>Dừng sau cảnh này</button>';
const head=document.querySelector('#flow-section .studio-page-head');head.append(group);group.append($('flow-status'));
const progress=document.createElement('div');progress.id='upscale-progress';progress.className='upscale-progress';progress.hidden=true;progress.setAttribute('role','status');head.after(progress);
const describe=q=>{if(!q)return '';const done=q.items.filter(i=>['downloaded','skipped'].includes(i.status)).length,failed=q.items.filter(i=>['failed','interrupted'].includes(i.status)).length,current=q.items.find(i=>i.status==='running');return `Upscale · ${done}/${q.items.length} cảnh đã xong${current?' · đang xử lý mã cảnh '+current.sceneId+' - '+(current.message||'Flow'):''}${q.skipped?' · '+q.skipped+' cảnh đã có bản chất lượng cao':''}${q.unsupported?' · '+q.unsupported+' cảnh chưa có video Flow phù hợp':''}${failed?' · '+failed+' lỗi (xem Nhật ký)':''}${q.status==='paused'?' · đã tạm dừng':''}`;};
function sync(data){latest=data;const busy=starting||data.flowBusy||data.generatingScript;$('upscale-all').disabled=Boolean(busy);$('upscale-pause').hidden=!data.upscaleBusy;$('upscale-pause').disabled=!!data.upscaleQueue?.pauseRequested;
  const jobs = data.flowBatch?.jobs || data.productionJobs || [];
  const has360 = jobs.some(j => j.configuration?.resolution === '360p' || (j.media?.metadata && Math.min(j.media.metadata.width, j.media.metadata.height) <= 360));
  const has720 = jobs.some(j => j.configuration?.resolution === '720p' || (j.media?.metadata && Math.min(j.media.metadata.width, j.media.metadata.height) > 360));
  const label = has360 && !has720 ? '720p' : (!has360 && has720 ? '1080p' : (data.project?.options?.resolution === '360p' || $('flow-resolution')?.value === '360p' ? '720p' : '1080p'));
  $('upscale-all').textContent = `Tải ${label} tất cả cảnh`;
  const q=data.upscaleQueue;progress.hidden=!q||q.projectId!==data.activeProjectId;progress.textContent=describe(q)+(q?.pauseRequested&&data.upscaleBusy?' - Đang dừng...' :'')+(q?.items.filter(i=>i.error).map(i=>' - Cảnh '+i.sceneId+': '+i.error).join('')||'');}
async function start(options={}){if(starting)return;starting=true;if(latest)sync(latest);try{const r=await window.studio.upscaleStart(options);if(!r.ok)throw Error(r.error);window.workspaceUI.updateStatus(r.data);if(r.data.upscaleQueue?.items.length)window.workspaceUI.notify('Đã xếp hàng tải upscale tuần tự. Theo dõi tiến trình hoặc Nhật ký.');else window.workspaceUI.notify(describe(r.data.upscaleQueue)||'Không có cảnh cần tải upscale.');await window.libraryUI.refresh(true);}catch(e){window.workspaceUI.notify(e.message);}finally{starting=false;if(latest)sync(latest);}}
$('upscale-all').onclick=()=>start();$('upscale-pause').onclick=async()=>{const r=await window.studio.upscalePause();if(r.ok)sync(r.data);else window.workspaceUI.notify(r.error);};window.upscaleUI={sync,start,describe};
setInterval(()=>{if(latest?.upscaleBusy)void window.studio.status().then(r=>{if(r.ok)window.workspaceUI.updateStatus(r.data);}).catch(()=>{});},1000);
})();

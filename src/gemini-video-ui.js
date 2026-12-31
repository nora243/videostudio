(() => {
  const $ = id => document.getElementById(id);
  const el = (tag, text, cls) => {
    const n = document.createElement(tag);
    if (text !== undefined && text !== null) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  };
  const notify = msg => window.workspaceUI?.notify?.(msg);
  const api = async promise => {
    const r = await promise;
    if (!r || !r.ok) throw new Error(r?.error || 'Lỗi không xác định.');
    return r.data;
  };

  const STATUS_LABEL = {
    queued: 'Chờ chạy',
    running: 'Đang chạy',
    retrying: 'Thử lại',
    completed: 'Hoàn tất',
    failed: 'Lỗi',
    interrupted: 'Gián đoạn',
    skipped: 'Bỏ qua'
  };
  const STAGE_LABEL = {
    queued: 'Chờ đến lượt',
    waiting: 'Chờ cảnh…',
    preparing: 'Chuẩn bị…',
    connecting: 'Mở trình duyệt…',
    generating: 'Đang tạo trên Gemini…',
    downloading: 'Đang tải video…',
    watermark: 'Đang xóa watermark…',
    saving: 'Đang lưu file…',
    done: 'Xong',
    paused: 'Đã tạm dừng',
    skipped: 'Đã bỏ qua',
    failed: 'Lỗi'
  };
  const RUN_LABEL = {
    idle: 'Sẵn sàng',
    running: 'Đang chạy song song…',
    pausing: 'Đang tạm dừng…',
    paused: 'Đã tạm dừng',
    completed: 'Hoàn tất',
    completed_with_errors: 'Hoàn tất (có lỗi)'
  };
  const PROFILE_STATE_LABEL = {
    starting: 'Khởi động…',
    running: 'Đang chạy',
    idle: 'Sẵn sàng',
    paused: 'Tạm dừng',
    quota_exhausted: 'Hết lượt Gemini',
    auth_required: 'Cần đăng nhập'
  };

  const nav = el('div', '✦   Gemini Video');
  nav.id = 'geminivideo-nav';
  nav.role = 'button';
  nav.tabIndex = 0;
  const flowNav = $('flow-nav');
  if (flowNav) flowNav.after(nav);
  else document.querySelector('aside nav').append(nav);

  const section = el('section');
  section.id = 'geminivideo-section';
  section.innerHTML = `
    <div class="gv-head">
      <div>
        <div class="eyebrow">TẠO VIDEO TỪ KỊCH BẢN JSON · GEMINI</div>
        <h1 id="gv-title">Gemini Video (Song song đa profile)</h1>
      </div>
      <div class="gv-head-actions">
        <span id="gv-global-pill" class="status-pill">Sẵn sàng</span>
      </div>
    </div>

    <div id="gv-banner" class="gv-banner" data-state="idle">
      <div class="gv-banner-main">
        <strong id="gv-banner-title">Sẵn sàng tạo video từ kịch bản JSON</strong>
        <span id="gv-banner-msg">Chọn file kịch bản hoặc phân cảnh ở cột trái, tick profile cần chạy rồi bấm "Chạy hàng đợi".</span>
      </div>
      <div class="gv-banner-actions">
        <button id="gv-start-btn">▶ Chạy hàng đợi</button>
        <button id="gv-pause-btn" class="secondary" hidden>⏸ Tạm dừng</button>
        <button id="gv-retry-all-btn" class="secondary" hidden>↻ Thử lại lỗi</button>
        <button id="gv-open-outputs-btn" class="secondary">Thư mục Output</button>
      </div>
    </div>

    <div class="gv-workbench">
      <div class="gv-left">
        <div class="gv-card">
          <div class="gv-card-head">
            <h2>1. Thư mục &amp; Tùy chọn</h2>
          </div>
          <label class="gv-field-label">Thư mục kịch bản JSON
            <div class="gv-path-row">
              <input id="gv-scripts-dir" type="text" readonly>
              <button id="gv-pick-scripts-dir" class="secondary" type="button">Chọn</button>
              <button id="gv-rescan-btn" class="secondary" type="button">↻ Quét</button>
            </div>
          </label>
          <label class="gv-field-label">Thư mục lưu kết quả (Outputs)
            <div class="gv-path-row">
              <input id="gv-outputs-dir" type="text" readonly>
              <button id="gv-pick-outputs-dir" class="secondary" type="button">Chọn</button>
            </div>
          </label>
          <div class="gv-options">
            <label class="gv-check"><input id="gv-opt-watermark" type="checkbox" checked> Xóa watermark</label>
            <label class="gv-check"><input id="gv-opt-skip-existing" type="checkbox" checked> Bỏ qua file đã có</label>
            <label class="gv-check"><input id="gv-opt-video-tool" type="checkbox" checked> Tự bật công cụ Tạo video</label>
            <label class="gv-check"><input id="gv-opt-telegram" type="checkbox"> Thông báo Telegram khi xong / lỗi dừng</label>
          </div>
          <details class="gv-tg-details">
            <summary>Cấu hình Telegram Bot</summary>
            <div class="gv-tg-fields">
              <label class="gv-field-label">Bot Token
                <input id="gv-tg-token" type="password" autocomplete="off" placeholder="123456:ABC-DEF...">
              </label>
              <label class="gv-field-label">Chat ID
                <input id="gv-tg-chat-id" type="text" autocomplete="off" placeholder="1937782789">
              </label>
              <div class="gv-btn-row">
                <button id="gv-tg-save-btn" class="secondary" type="button">Lưu</button>
                <button id="gv-tg-test-btn" class="secondary" type="button">Gửi thử</button>
              </div>
            </div>
          </details>
        </div>

        <div class="gv-card">
          <div class="gv-card-head">
            <h2>2. Chế độ chạy &amp; Tài khoản</h2>
            <small id="gv-profile-count">0 đã chọn</small>
          </div>
          <div class="gv-mode-switch" role="tablist" aria-label="Chế độ chạy Gemini Video">
            <button id="gv-mode-desktop" class="gv-mode-btn" type="button" role="tab">App Gemini Desktop</button>
            <button id="gv-mode-browser" class="gv-mode-btn" type="button" role="tab">Chrome đa profile</button>
          </div>
          <div id="gv-desktop-box" class="gv-desktop-box" hidden>
            <div id="gv-desktop-status" class="gv-desktop-status" data-state="checking">Đang kiểm tra App Gemini Desktop…</div>
            <label class="gv-check gv-desktop-toggle"><input id="gv-opt-desktop-task-mode" type="checkbox"> Tạo tất cả video trong 1 luồng Nhiệm vụ</label>
            <label class="gv-check gv-desktop-toggle"><input id="gv-opt-desktop-extend" type="checkbox" checked> Tự động Extend liền mạch theo kịch bản (tối đa 1 lần nối)</label>
            <label class="gv-check gv-desktop-toggle"><input id="gv-opt-desktop-bg-mode" type="checkbox" checked> Chạy nền (hạn chế chiếm màn hình · hỗ trợ Desktop 2)</label>
            <label class="gv-check gv-desktop-toggle"><input id="gv-opt-desktop-auto-rotate" type="checkbox" checked> Tự đổi tài khoản còn hạn mức khi đạt giới hạn</label>
            <div class="gv-btn-row">
              <button id="gv-open-desktop-btn" type="button">Mở App Gemini</button>
              <button id="gv-check-desktop-btn" class="secondary" type="button">↻ Kiểm tra</button>
            </div>
            <div class="gv-desktop-accounts-panel">
              <div class="gv-desktop-accounts-head">
                <strong>Tài khoản App Gemini</strong>
                <div class="gv-btn-row">
                  <button id="gv-desktop-scan-acc-btn" class="secondary" type="button">↻ Quét TK</button>
                  <button id="gv-desktop-read-usage-btn" class="secondary" type="button">📊 Đọc hạn mức</button>
                </div>
              </div>
              <div id="gv-desktop-accounts-list" class="gv-desktop-accounts-list">
                <div class="gv-empty">Bấm "↻ Quét TK" để nạp danh sách tài khoản đã đăng nhập trên App Gemini.</div>
              </div>
            </div>
            <small id="gv-desktop-note" class="gv-desktop-note">Chạy tuần tự qua App Gemini Desktop (Windows) — tạo nhanh, tự tải MP4 từ Downloads, tự xóa watermark và lưu vào thư mục Output.</small>
          </div>
          <div id="gv-browser-profiles-box">
            <div class="gv-btn-row">
              <button id="gv-profiles-all" class="secondary" type="button">Chọn tất cả</button>
              <button id="gv-profiles-none" class="secondary" type="button">Bỏ chọn</button>
            </div>
            <div id="gv-profiles-list" class="gv-profiles-list"></div>
          </div>
        </div>

        <div class="gv-card">
          <div class="gv-card-head">
            <h2>3. Chọn file kịch bản JSON</h2>
            <div class="gv-btn-row">
              <button id="gv-reload-scripts-btn" class="secondary" type="button" title="Tải lại danh sách thư mục và file kịch bản JSON">↻ Reload</button>
              <button id="gv-pick-file-btn" class="secondary" type="button">+ File lẻ</button>
            </div>
          </div>
          <div class="gv-folder-picker">
            <div class="gv-folder-head">
              <small id="gv-folder-summary">Thư mục: 0/0 đã chọn</small>
              <button id="gv-folders-clear-btn" class="secondary gv-mini-btn" type="button" hidden>Bỏ chọn</button>
            </div>
            <div id="gv-folder-list" class="gv-folder-list">
              <div class="gv-empty">Đang tải danh sách thư mục…</div>
            </div>
          </div>
          <input id="gv-script-search" class="gv-script-search" type="search" placeholder="Tìm tên file hoặc tiêu đề…">
          <div class="gv-btn-row gv-script-quickbar">
            <button id="gv-scripts-select-missing" class="secondary" type="button" title="Chọn nhanh tất cả file có phân cảnh đang trống chưa tạo">Chọn cảnh trống</button>
            <button id="gv-scripts-select-all" class="secondary" type="button">Tất cả</button>
            <button id="gv-scripts-clear-ticks" class="secondary" type="button">Bỏ tick</button>
          </div>
          <div id="gv-script-list" class="gv-script-list"><div class="gv-empty">Chưa chọn thư mục nào. Hãy tick 1 hoặc nhiều thư mục ở trên để tải file kịch bản JSON.</div></div>
          <p id="gv-script-warnings" class="gv-warning-note" hidden></p>
          <div class="gv-btn-row">
            <button id="gv-enqueue-missing-btn" type="button">+ Thêm cảnh trống</button>
            <button id="gv-enqueue-scripts-btn" class="secondary" type="button">+ Thêm file đã tick</button>
          </div>
        </div>

        <div class="gv-card">
          <div class="gv-card-head">
            <h2>4. Phân cảnh trong file</h2>
            <small id="gv-active-script-label">Chưa chọn file</small>
          </div>
          <div class="gv-btn-row">
            <button id="gv-scenes-all" class="secondary" type="button">Tất cả</button>
            <button id="gv-scenes-missing" class="secondary" type="button">Chỉ chưa có</button>
            <button id="gv-scenes-none" class="secondary" type="button">Bỏ chọn</button>
          </div>
          <div id="gv-scene-list" class="gv-scene-list"><div class="gv-empty">Bấm vào một file kịch bản ở mục 3 để xem và chọn phân cảnh.</div></div>
          <div class="gv-btn-row">
            <button id="gv-enqueue-scenes-btn" type="button">+ Thêm phân cảnh đã chọn</button>
          </div>
        </div>
      </div>

      <div class="gv-right">
        <div class="gv-metrics">
          <div class="gv-metric"><span>Tổng hàng đợi</span><strong id="gv-m-total">0</strong></div>
          <div class="gv-metric"><span>Đang chạy</span><strong id="gv-m-running">0</strong></div>
          <div class="gv-metric"><span>Hoàn tất</span><strong id="gv-m-completed">0</strong></div>
          <div class="gv-metric"><span>Lỗi / Chờ</span><strong id="gv-m-pending">0</strong></div>
        </div>

        <div class="gv-queue-panel">
          <div class="gv-queue-toolbar">
            <input id="gv-queue-search" type="search" placeholder="Lọc theo tên kịch bản, ID cảnh, profile…">
            <select id="gv-queue-filter">
              <option value="all">Tất cả trạng thái</option>
              <option value="queued">Chờ chạy</option>
              <option value="running">Đang chạy</option>
              <option value="completed">Hoàn tất</option>
              <option value="failed">Lỗi</option>
              <option value="interrupted">Gián đoạn</option>
              <option value="skipped">Bỏ qua</option>
            </select>
            <button id="gv-clear-finished-btn" class="secondary" type="button">Xóa đã xong</button>
            <button id="gv-clear-all-btn" class="secondary" type="button">Xóa hết</button>
          </div>
          <div class="gv-table-wrap">
            <table class="gv-table">
              <thead>
                <tr>
                  <th>Kịch bản / Phân cảnh</th>
                  <th style="width:140px">Profile</th>
                  <th style="width:140px">Trạng thái</th>
                  <th style="width:185px">Thao tác</th>
                </tr>
              </thead>
              <tbody id="gv-queue-body"></tbody>
            </table>
            <div id="gv-queue-empty" class="gv-empty">Hàng đợi trống. Chọn kịch bản hoặc phân cảnh ở bên trái để thêm vào.</div>
          </div>
        </div>

        <div class="gv-bottom">
          <div class="gv-subpanel">
            <div class="gv-subpanel-head">
              <h3>Chi tiết phân cảnh</h3>
              <div id="gv-detail-actions" class="gv-btn-row"></div>
            </div>
            <div id="gv-detail-body" class="gv-subpanel-body">Chọn một dòng trong hàng đợi để xem đường dẫn output, lỗi hoặc prompt.</div>
          </div>
          <div class="gv-subpanel">
            <div class="gv-subpanel-head">
              <h3>Nhật ký trực tiếp</h3>
            </div>
            <div class="gv-subpanel-body">
              <pre id="gv-events" class="gv-events">Chưa có sự kiện.</pre>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
  document.querySelector('main').append(section);

  let state = { busy: false, status: 'idle', config: {}, tasks: [], desktopAccounts: [], profileStates: {}, events: [], profiles: [], metrics: {} };
  let desktopStatus = null;
  let checkingDesktop = false;
  let syncingDesktopAccounts = false;
  let catalog = { scriptsDir: '', outputsDir: '', scripts: [], categories: [], folders: [], warnings: [] };
  let availableFolders = [];
  let folderStats = {};
  let folderStatsSeq = 0;
  let loadingFolderStats = false;
  let foldersLoaded = false;
  const selectedFolders = new Set();
  const manualScripts = new Map();
  const tickedScripts = new Set();
  const tickedScenes = new Set();
  let activeScriptPath = null;
  let activeTaskId = null;
  const promptOpenByTask = new Map();
  const promptDraftByTask = new Map();
  let lastDetailSignature = '';
  let lastEventsText = '';
  let pollTimer = null;
  let scanning = false;
  let scanSeq = 0;

  async function runAction(fn) {
    try {
      const res = await fn();
      if (res && res.tasks) {
        state = res;
        renderState();
      }
      return res;
    } catch (err) {
      notify(err.message);
      return null;
    }
  }

  function activeScript() {
    return catalog.scripts.find(s => s.filePath === activeScriptPath) || null;
  }

  function renderProfiles() {
    const host = $('gv-profiles-list');
    host.replaceChildren();
    const selected = new Set(state.config?.selectedProfileIds || []);
    const profiles = state.profiles || [];
    $('gv-profile-count').textContent = `${selected.size}/${profiles.length} đã chọn`;
    if (!profiles.length) {
      host.append(el('div', 'Chưa có profile nào. Vào mục Profile để thêm.', 'gv-empty'));
      return;
    }
    for (const p of profiles) {
      const isSelected = selected.has(p.id);
      const pState = state.profileStates?.[p.id];
      const row = el('div', null, 'gv-profile-row' + (isSelected ? ' is-selected' : ''));
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = isSelected;
      cb.style.width = 'auto';
      cb.style.margin = '0';
      cb.disabled = Boolean(state.busy);
      cb.addEventListener('change', async () => {
        const next = new Set(state.config?.selectedProfileIds || []);
        if (cb.checked) next.add(p.id);
        else next.delete(p.id);
        await runAction(() => api(window.studio.gvConfig({ selectedProfileIds: [...next] })));
      });

      const info = el('div', null, 'gv-profile-info');
      info.append(el('strong', p.name));
      const sub = pState?.error
        ? pState.error
        : pState?.sceneId
          ? `Đang xử lý: ${pState.sceneId} (${STAGE_LABEL[pState.stage] || pState.stage})`
          : pState
            ? `Xong: ${pState.completedCount || 0} · Lỗi: ${pState.failedCount || 0}`
            : (p.email || 'Chưa chạy');
      info.append(el('small', sub));

      row.append(cb, info);
      if (pState?.status) {
        const pill = el('span', PROFILE_STATE_LABEL[pState.status] || pState.status, 'gv-profile-pill');
        pill.dataset.state = pState.status;
        row.append(pill);
      }

      const openBtn = el('button', 'Mở Gemini', 'secondary');
      openBtn.type = 'button';
      openBtn.addEventListener('click', () => runAction(async () => {
        await api(window.studio.gvOpenGemini({ profileId: p.id }));
        notify(`Đã mở Gemini trên profile ${p.name}.`);
      }));
      row.append(openBtn);
      host.append(row);
    }
  }

  function syncSelectedFoldersFromConfig() {
    selectedFolders.clear();
    const saved = Array.isArray(state.config?.selectedScriptFolders) ? state.config.selectedScriptFolders : [];
    for (const name of saved) {
      const clean = String(name || '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
      if (clean) selectedFolders.add(clean);
    }
  }

  async function persistSelectedFolders() {
    const list = [...selectedFolders];
    state.config = { ...(state.config || {}), selectedScriptFolders: list };
    try {
      await api(window.studio.gvConfig({ selectedScriptFolders: list }));
    } catch {
      // Non-fatal UI persistence failure
    }
  }

  function mergeCatalogScripts(folderScripts) {
    const list = Array.isArray(folderScripts) ? folderScripts : [];
    const seen = new Set(list.map(s => s.filePath));
    const extras = [];
    for (const item of manualScripts.values()) {
      if (!seen.has(item.filePath)) extras.push(item);
    }
    return [...extras, ...list];
  }

  function pruneSelections() {
    const validPaths = new Set((catalog.scripts || []).map(s => s.filePath));
    for (const p of [...tickedScripts]) {
      if (!validPaths.has(p)) tickedScripts.delete(p);
    }
    if (activeScriptPath && !validPaths.has(activeScriptPath)) {
      activeScriptPath = null;
      tickedScenes.clear();
      return;
    }
    const active = activeScript();
    if (active) {
      const validScenes = new Set((active.scenes || []).map(sc => sc.id));
      for (const sid of [...tickedScenes]) {
        if (!validScenes.has(sid)) tickedScenes.delete(sid);
      }
    }
  }

  function getFilteredScripts() {
    const query = ($('gv-script-search')?.value || '').trim().toLowerCase();
    return (catalog.scripts || []).filter(s => {
      if (!query) return true;
      return `${s.fileName} ${s.title} ${s.category}`.toLowerCase().includes(query);
    });
  }

  function collectMissingSceneRefs(scripts) {
    const refs = [];
    for (const s of scripts || []) {
      for (const sc of s.scenes || []) {
        if (!sc.exists) refs.push({ scriptPath: s.filePath, sceneId: sc.id });
      }
    }
    return refs;
  }

  function setReloadButtonsDisabled(disabled) {
    const reloadBtn = $('gv-reload-scripts-btn');
    const rescanBtn = $('gv-rescan-btn');
    if (reloadBtn) reloadBtn.disabled = disabled;
    if (rescanBtn) rescanBtn.disabled = disabled;
  }

  function syncFolderStatsFromScannedScripts(scripts, scannedFolders) {
    const folderSet = new Set((scannedFolders || []).filter(Boolean));
    if (!folderSet.size) return;
    const next = { ...folderStats };
    for (const name of folderSet) {
      next[name] = { incompleteEpisodes: 0, totalValidEpisodes: 0, missingScenes: 0, totalScenes: 0 };
    }
    for (const s of scripts || []) {
      const cat = s.category;
      if (!folderSet.has(cat)) continue;
      const bucket = next[cat];
      const total = Number(s.totalScenes) || 0;
      const existing = Number(s.existingCount) || 0;
      const missing = Math.max(0, total - existing);
      bucket.totalValidEpisodes++;
      bucket.totalScenes += total;
      if (missing > 0) {
        bucket.incompleteEpisodes++;
        bucket.missingScenes += missing;
      }
    }
    folderStats = next;
  }

  async function loadFolderStats(folderNames) {
    const seq = ++folderStatsSeq;
    const names = Array.isArray(folderNames) ? folderNames : [];
    if (!names.length) {
      folderStats = {};
      loadingFolderStats = false;
      renderFolders();
      return;
    }
    loadingFolderStats = true;
    renderFolders();
    try {
      const res = await api(window.studio.gvFolderStats({
        scriptsDir: state.config?.scriptsDir,
        outputsDir: state.config?.outputsDir,
        folders: names
      }));
      if (seq !== folderStatsSeq) return;
      folderStats = res?.stats && typeof res.stats === 'object' ? { ...res.stats } : {};
    } catch {
      // Non-fatal: keep existing counts/file totals visible
    } finally {
      if (seq === folderStatsSeq) {
        loadingFolderStats = false;
        renderFolders();
      }
    }
  }

  function renderFolders() {
    const summary = $('gv-folder-summary');
    const clearBtn = $('gv-folders-clear-btn');
    const host = $('gv-folder-list');
    if (!host) return;
    if (summary) {
      let summaryText = `Thư mục: ${selectedFolders.size}/${availableFolders.length} đã chọn`;
      if (availableFolders.length > 0) {
        let statsCount = 0;
        let totalIncompleteEpisodes = 0;
        for (const f of availableFolders) {
          const st = folderStats[f.name];
          if (st) {
            statsCount++;
            totalIncompleteEpisodes += Number(st.incompleteEpisodes) || 0;
          }
        }
        if (loadingFolderStats && statsCount === 0) {
          summaryText += ' · Đang kiểm tra…';
        } else if (statsCount > 0) {
          summaryText += totalIncompleteEpisodes > 0
            ? ` · Thiếu ${totalIncompleteEpisodes} tập`
            : statsCount === availableFolders.length
              ? ' · Đủ tất cả'
              : '';
          if (loadingFolderStats) summaryText += ' (đang cập nhật…)';
        }
      }
      summary.textContent = summaryText;
    }
    if (clearBtn) clearBtn.hidden = selectedFolders.size === 0;
    const prevScrollTop = host.scrollTop;
    host.replaceChildren();
    if (!availableFolders.length) {
      host.append(el('div', scanning ? 'Đang tải danh sách thư mục…' : 'Không tìm thấy thư mục chứa file JSON.', 'gv-empty'));
      return;
    }
    for (const f of availableFolders) {
      const isSelected = selectedFolders.has(f.name);
      const row = el('div', null, 'gv-folder-item' + (isSelected ? ' is-selected' : ''));
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = isSelected;
      cb.addEventListener('click', e => e.stopPropagation());
      const toggle = () => {
        if (selectedFolders.has(f.name)) selectedFolders.delete(f.name);
        else selectedFolders.add(f.name);
        void persistSelectedFolders();
        void loadSelectedFoldersOnly();
      };
      cb.addEventListener('change', toggle);
      const nameEl = el('span', f.name, 'gv-folder-name');
      nameEl.title = f.name;
      const st = folderStats[f.name];
      let badge;
      if (st && st.totalValidEpisodes > 0) {
        if (st.incompleteEpisodes > 0) {
          badge = el('span', `Thiếu ${st.incompleteEpisodes}/${st.totalValidEpisodes}`, 'gv-count-badge is-missing');
          badge.title = `Còn ${st.incompleteEpisodes}/${st.totalValidEpisodes} tập thiếu cảnh (${st.missingScenes} cảnh chưa tạo)`;
        } else {
          badge = el('span', `Đủ ${st.totalValidEpisodes}/${st.totalValidEpisodes}`, 'gv-count-badge is-done');
          badge.title = `Đã đủ tất cả ${st.totalValidEpisodes}/${st.totalValidEpisodes} tập`;
        }
      } else {
        badge = el('span', String(f.count), 'gv-count-badge');
        badge.title = loadingFolderStats ? 'Đang kiểm tra số tập thiếu cảnh…' : `${f.count} file JSON`;
      }
      row.append(cb, nameEl, badge);
      row.addEventListener('click', toggle);
      host.append(row);
    }
    host.scrollTop = prevScrollTop;
  }

  function renderCatalog() {
    const list = $('gv-script-list');
    const prevScrollTop = list.scrollTop;
    list.replaceChildren();

    const filtered = getFilteredScripts();

    if (!filtered.length) {
      const msg = scanning
        ? 'Đang tải kịch bản trong thư mục đã chọn…'
        : selectedFolders.size === 0 && manualScripts.size === 0
          ? 'Chưa chọn thư mục nào. Hãy tick 1 hoặc nhiều thư mục ở trên để tải file kịch bản JSON.'
          : 'Không tìm thấy file kịch bản JSON phù hợp.';
      list.append(el('div', msg, 'gv-empty'));
    } else {
      for (const s of filtered) {
        const item = el('div', null, 'gv-script-item' + (s.filePath === activeScriptPath ? ' is-active' : ''));
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = tickedScripts.has(s.filePath);
        cb.addEventListener('click', e => e.stopPropagation());
        cb.addEventListener('change', () => {
          if (cb.checked) tickedScripts.add(s.filePath);
          else tickedScripts.delete(s.filePath);
          updateEnqueueButtons();
        });

        const meta = el('div', null, 'gv-script-meta');
        meta.append(el('strong', s.fileName), el('small', `${s.category} · ${s.title}`));
        const badge = el('span', `${s.existingCount}/${s.totalScenes}`, 'gv-count-badge' + (s.existingCount === s.totalScenes && s.totalScenes > 0 ? ' is-done' : ''));
        item.append(cb, meta, badge);
        item.addEventListener('click', () => {
          if (activeScriptPath !== s.filePath) {
            activeScriptPath = s.filePath;
            tickedScenes.clear();
          }
          renderCatalog();
          renderScenes();
        });
        list.append(item);
      }
    }

    const warn = $('gv-script-warnings');
    if (catalog.warnings?.length) {
      warn.hidden = false;
      warn.textContent = catalog.warnings.slice(0, 5).join('\n');
    } else {
      warn.hidden = true;
      warn.textContent = '';
    }
    list.scrollTop = prevScrollTop;
    updateEnqueueButtons();
  }

  function renderScenes() {
    const script = activeScript();
    const host = $('gv-scene-list');
    host.replaceChildren();
    if (!script) {
      $('gv-active-script-label').textContent = 'Chưa chọn file';
      host.append(el('div', 'Bấm vào một file kịch bản ở mục 3 để xem và chọn phân cảnh.', 'gv-empty'));
      updateEnqueueButtons();
      return;
    }
    $('gv-active-script-label').textContent = `${script.fileName} (${script.existingCount}/${script.totalScenes} đã có)`;
    for (const sc of script.scenes) {
      const row = el('div', null, 'gv-scene-item');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = tickedScenes.has(sc.id);
      cb.addEventListener('change', () => {
        if (cb.checked) tickedScenes.add(sc.id);
        else tickedScenes.delete(sc.id);
        updateEnqueueButtons();
      });
      const info = el('div', null, 'gv-scene-info');
      info.append(el('strong', `${sc.id} — ${sc.title}`));
      const extLabel = sc.extendFromPrev && sc.prevSceneId ? ` · ↪ Extend từ ${sc.prevSceneId}` : '';
      info.append(el('small', `${sc.duration ? sc.duration + 's · ' : ''}${sc.exists ? '✓ Đã có file .mp4' : 'Chưa tạo'}${extLabel}`));
      row.append(cb, info);
      host.append(row);
    }
    updateEnqueueButtons();
  }

  function updateEnqueueButtons() {
    const filtered = getFilteredScripts();
    const filteredMissingRefs = collectMissingSceneRefs(filtered);
    const selectMissingBtn = $('gv-scripts-select-missing');
    if (selectMissingBtn) {
      selectMissingBtn.textContent = filteredMissingRefs.length
        ? `Chọn cảnh trống (${filteredMissingRefs.length})`
        : 'Chọn cảnh trống';
      selectMissingBtn.disabled = filteredMissingRefs.length === 0;
    }
    const selectAllBtn = $('gv-scripts-select-all');
    if (selectAllBtn) selectAllBtn.disabled = filtered.length === 0;

    const missingTargetScripts = tickedScripts.size > 0
      ? (catalog.scripts || []).filter(s => tickedScripts.has(s.filePath))
      : filtered;
    const targetMissingRefs = collectMissingSceneRefs(missingTargetScripts);
    const enqueueMissingBtn = $('gv-enqueue-missing-btn');
    if (enqueueMissingBtn) {
      enqueueMissingBtn.textContent = targetMissingRefs.length
        ? `+ Thêm ${targetMissingRefs.length} cảnh trống`
        : '+ Thêm cảnh trống';
      enqueueMissingBtn.disabled = targetMissingRefs.length === 0;
    }

    const enqueueScriptsBtn = $('gv-enqueue-scripts-btn');
    enqueueScriptsBtn.textContent = tickedScripts.size
      ? `+ Thêm ${tickedScripts.size} file đã tick`
      : '+ Thêm file đã tick';
    enqueueScriptsBtn.disabled = tickedScripts.size === 0;

    $('gv-enqueue-scenes-btn').textContent = tickedScenes.size
      ? `+ Thêm ${tickedScenes.size} phân cảnh đã chọn`
      : '+ Thêm phân cảnh đã chọn';
  }

  function renderQueue() {
    const tbody = $('gv-queue-body');
    tbody.replaceChildren();
    const query = ($('gv-queue-search').value || '').trim().toLowerCase();
    const filter = $('gv-queue-filter').value || 'all';

    const tasks = (state.tasks || []).filter(t => {
      if (filter !== 'all') {
        if (filter === 'running') {
          if (t.status !== 'running' && t.status !== 'retrying') return false;
        } else if (t.status !== filter) return false;
      }
      if (!query) return true;
      return `${t.scriptFileName} ${t.scriptStem} ${t.sceneId} ${t.sceneTitle} ${t.profileName || ''} ${t.error || ''}`.toLowerCase().includes(query);
    });

    $('gv-queue-empty').hidden = tasks.length > 0;
    for (const t of tasks) {
      const tr = document.createElement('tr');
      if (t.id === activeTaskId) tr.className = 'is-active';
      tr.addEventListener('click', () => {
        activeTaskId = t.id;
        renderQueue();
        renderDetail();
      });

      const tdMain = document.createElement('td');
      const mainDiv = el('div', null, 'gv-cell-main');
      mainDiv.append(
        el('strong', `${t.scriptStem} / ${t.sceneId}`),
        el('small', `${t.sceneTitle || ''}${t.skippedExisting ? ' · (dùng file đã có)' : ''}${t.extendedFromSceneId ? ' · ↪ đã Extend & cắt gọn' : (t.extendFromPrev ? ' · ↪ Extend' : '')}`)
      );
      tdMain.append(mainDiv);

      const tdProfile = document.createElement('td');
      tdProfile.textContent = t.profileName || '—';

      const tdStatus = document.createElement('td');
      const pill = el('span', STATUS_LABEL[t.status] || t.status, 'gv-pill');
      pill.dataset.status = t.status;
      tdStatus.append(pill);
      const stageTxt = t.stage === 'watermark' && t.progress > 0 && t.progress < 1
        ? `Xóa watermark ${Math.round(t.progress * 100)}%`
        : (STAGE_LABEL[t.stage] || t.stage || '');
      if (stageTxt) tdStatus.append(el('span', stageTxt, 'gv-stage-text'));

      const tdAct = document.createElement('td');
      const acts = el('div', null, 'gv-row-actions');
      acts.addEventListener('click', e => e.stopPropagation());

      if (t.status === 'completed') {
        const playBtn = el('button', '▶ Mở');
        playBtn.type = 'button';
        playBtn.title = t.outputFile;
        playBtn.addEventListener('click', () => runAction(() => api(window.studio.gvOpenOutput({ mode: 'play', target: t.outputFile }))));
        acts.append(playBtn);

        const revBtn = el('button', '📁', 'secondary');
        revBtn.type = 'button';
        revBtn.title = 'Mở vị trí file';
        revBtn.addEventListener('click', () => runAction(() => api(window.studio.gvOpenOutput({ mode: 'reveal', target: t.outputFile }))));
        acts.append(revBtn);
      }
      if (['failed', 'interrupted', 'skipped'].includes(t.status)) {
        const retryBtn = el('button', '↻', 'secondary');
        retryBtn.type = 'button';
        retryBtn.title = 'Thử lại phân cảnh này';
        retryBtn.addEventListener('click', () => runAction(() => api(window.studio.gvRetry({ taskId: t.id }))));
        acts.append(retryBtn);
      }
      if (['queued', 'running', 'retrying', 'interrupted'].includes(t.status)) {
        const skipBtn = el('button', 'Bỏ qua', 'secondary');
        skipBtn.type = 'button';
        skipBtn.addEventListener('click', () => runAction(() => api(window.studio.gvSkip(t.id))));
        acts.append(skipBtn);
      }
      if (!['running', 'retrying'].includes(t.status)) {
        const delBtn = el('button', '✕', 'secondary');
        delBtn.type = 'button';
        delBtn.title = 'Xóa khỏi hàng đợi';
        delBtn.addEventListener('click', () => runAction(() => api(window.studio.gvRemove(t.id))));
        acts.append(delBtn);
      }
      tdAct.append(acts);

      tr.append(tdMain, tdProfile, tdStatus, tdAct);
      tbody.append(tr);
    }
  }

  function renderDetail(force = false) {
    const body = $('gv-detail-body');
    const acts = $('gv-detail-actions');
    const task = (state.tasks || []).find(t => t.id === activeTaskId);

    const signature = task
      ? JSON.stringify([
        task.id,
        task.status,
        task.error || '',
        task.errorCode || '',
        task.conversationUrl || '',
        task.outputFile || '',
        task.prompt || '',
        task.softenedPrompt || '',
        task.metadata?.width || 0,
        task.metadata?.duration || 0
      ])
      : 'none';

    if (!force && signature === lastDetailSignature) return;
    if (
      !force &&
      task &&
      document.activeElement?.dataset?.gvPromptTaskId === task.id
    ) {
      promptDraftByTask.set(task.id, document.activeElement.value);
      return;
    }

    lastDetailSignature = signature;
    body.replaceChildren();
    acts.replaceChildren();

    if (!task) {
      body.textContent = 'Chọn một dòng trong hàng đợi để xem đường dẫn output, lỗi hoặc prompt.';
      return;
    }

    if (task.conversationUrl && task.profileId && task.profileId !== '__desktop__') {
      const chatBtn = el('button', 'Mở chat Gemini', 'secondary');
      chatBtn.type = 'button';
      chatBtn.addEventListener('click', () => runAction(() => api(window.studio.gvOpenGemini({ profileId: task.profileId, url: task.conversationUrl }))));
      acts.append(chatBtn);
    }
    const dirBtn = el('button', 'Mở thư mục', 'secondary');
    dirBtn.type = 'button';
    dirBtn.addEventListener('click', () => runAction(() => api(window.studio.gvOpenOutput({ mode: 'folder', target: task.outputDir }))));
    acts.append(dirBtn);

    body.append(el('strong', `${task.scriptFileName} → ${task.sceneId}.mp4`));
    body.append(el('div', task.outputFile, 'gv-detail-path'));
    if (task.error) {
      body.append(el('div', `[${task.errorCode || 'ERROR'}] ${task.error}`, 'gv-detail-error'));
    }
    if (task.metadata?.width) {
      body.append(el('small', `${task.metadata.width}×${task.metadata.height} · ${Number(task.metadata.duration || 0).toFixed(1)}s`));
    }
    const details = document.createElement('details');
    const defaultOpen = Boolean(task.error && ['GEMINI_PROMPT_REFUSED', 'GEMINI_POLICY_BLOCKED', 'GEMINI_TEXT_ONLY'].includes(task.errorCode));
    details.open = promptOpenByTask.has(task.id) ? promptOpenByTask.get(task.id) : defaultOpen;
    details.addEventListener('toggle', () => {
      promptOpenByTask.set(task.id, details.open);
    });
    details.append(el('summary', 'Chỉnh sửa prompt gửi lên Gemini'));
    const editor = document.createElement('textarea');
    editor.className = 'gv-detail-prompt';
    editor.dataset.gvPromptTaskId = task.id;
    editor.rows = 6;
    editor.style.width = '100%';
    editor.style.marginTop = '6px';
    editor.value = promptDraftByTask.has(task.id)
      ? promptDraftByTask.get(task.id)
      : (task.softenedPrompt || task.prompt || '');
    editor.disabled = ['running', 'retrying'].includes(task.status);
    editor.addEventListener('input', () => {
      promptDraftByTask.set(task.id, editor.value);
    });
    const saveRow = el('div', null, 'gv-btn-row');
    saveRow.style.marginTop = '6px';
    const saveBtn = el('button', 'Lưu prompt', 'secondary');
    saveBtn.type = 'button';
    saveBtn.disabled = editor.disabled;
    saveBtn.addEventListener('click', () => runAction(async () => {
      const res = await api(window.studio.gvUpdatePrompt({ taskId: task.id, prompt: editor.value }));
      promptDraftByTask.delete(task.id);
      lastDetailSignature = '';
      notify('Đã lưu prompt mới.');
      return res;
    }));
    saveRow.append(saveBtn);
    details.append(editor, saveRow);
    body.append(details);
  }

  function formatDesktopReset(resetText, resetAt) {
    if (resetText) return resetText;
    if (!resetAt) return '';
    const d = new Date(resetAt);
    if (Number.isNaN(d.getTime())) return '';
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `Đặt lại lúc ${hh}:${mm}`;
  }

  function renderDesktopAccounts() {
    const host = $('gv-desktop-accounts-list');
    if (!host) return;
    host.replaceChildren();
    const accounts = Array.isArray(state.desktopAccounts) ? state.desktopAccounts : [];
    const scanBtn = $('gv-desktop-scan-acc-btn');
    const usageBtn = $('gv-desktop-read-usage-btn');
    if (scanBtn) scanBtn.disabled = Boolean(state.busy || syncingDesktopAccounts);
    if (usageBtn) usageBtn.disabled = Boolean(state.busy || syncingDesktopAccounts);

    if (!accounts.length) {
      host.append(el('div', syncingDesktopAccounts ? 'Đang quét tài khoản trên App Gemini…' : 'Bấm "↻ Quét TK" để nạp danh sách tài khoản đã đăng nhập trên App Gemini.', 'gv-empty'));
      return;
    }

    const STATUS_TXT = {
      available: 'Còn lượt',
      warning: 'Sắp hết',
      exhausted: 'Đạt hạn mức',
      disabled: 'Đang tắt'
    };

    for (const acc of accounts) {
      const stKey = acc.status || (acc.enabled === false ? 'disabled' : 'available');
      const card = el('div', null, 'gv-acc-card' + (acc.active ? ' is-active' : '') + (acc.enabled === false ? ' is-disabled' : ''));

      const top = el('div', null, 'gv-acc-top');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = acc.enabled !== false;
      cb.disabled = Boolean(state.busy || syncingDesktopAccounts);
      cb.style.width = 'auto';
      cb.style.margin = '0';
      cb.addEventListener('change', () => runAction(() => api(window.studio.gvDesktopAccountToggle({
        email: acc.email,
        enabled: cb.checked
      }))));

      const identity = el('div', null, 'gv-acc-identity');
      const nameRow = el('div', null, 'gv-acc-name-row');
      nameRow.append(el('strong', acc.name || acc.email));
      if (acc.tier) nameRow.append(el('span', acc.tier, 'gv-acc-tier'));
      if (acc.active) nameRow.append(el('span', 'Đang dùng', 'gv-acc-active-tag'));
      identity.append(nameRow, el('small', acc.email));

      const pill = el('span', STATUS_TXT[stKey] || stKey, 'gv-acc-pill');
      pill.dataset.state = stKey;
      top.append(cb, identity, pill);
      card.append(top);

      if (acc.currentPercent !== null && acc.currentPercent !== undefined) {
        const curPct = Math.max(0, Math.min(100, Number(acc.currentPercent) || 0));
        const barWrap = el('div', null, 'gv-acc-bar');
        const fill = el('div', null, 'gv-acc-bar-fill');
        fill.style.width = `${curPct}%`;
        fill.dataset.state = curPct >= 100 ? 'exhausted' : curPct >= 80 ? 'warning' : 'available';
        barWrap.append(fill);
        card.append(barWrap);
      }

      const curReset = formatDesktopReset(acc.currentResetText, acc.currentResetAt || acc.exhaustedUntil);
      const wkReset = formatDesktopReset(acc.weeklyResetText, acc.weeklyResetAt);
      const metaLines = el('div', null, 'gv-acc-meta');
      const curStr = acc.currentPercent !== null && acc.currentPercent !== undefined
        ? `Hiện tại: ${acc.currentPercent}%${curReset ? ` (${curReset})` : ''}`
        : `Hiện tại: chưa đọc${curReset ? ` (${curReset})` : ''}`;
      metaLines.append(el('span', curStr));
      if (acc.weeklyPercent !== null && acc.weeklyPercent !== undefined) {
        metaLines.append(el('span', `Tuần: ${acc.weeklyPercent}%${wkReset ? ` (${wkReset})` : ''}`));
      }
      card.append(metaLines);

      const acts = el('div', null, 'gv-acc-actions');
      if (!acc.active) {
        const useBtn = el('button', 'Dùng', 'secondary');
        useBtn.type = 'button';
        useBtn.disabled = Boolean(state.busy || syncingDesktopAccounts);
        useBtn.addEventListener('click', () => runAction(async () => {
          syncingDesktopAccounts = true;
          renderDesktopAccounts();
          try {
            const res = await api(window.studio.gvDesktopAccountSwitch({ email: acc.email, readUsage: true }));
            notify(`Đã chuyển sang tài khoản ${acc.email}.`);
            void refreshDesktopStatus();
            return res;
          } finally {
            syncingDesktopAccounts = false;
            renderDesktopAccounts();
          }
        }));
        acts.append(useBtn);
      }
      const refreshBtn = el('button', '↻ Hạn mức', 'secondary');
      refreshBtn.type = 'button';
      refreshBtn.disabled = Boolean(state.busy || syncingDesktopAccounts);
      refreshBtn.addEventListener('click', () => runAction(async () => {
        syncingDesktopAccounts = true;
        renderDesktopAccounts();
        try {
          const res = await api(window.studio.gvDesktopAccountsSync({ readUsage: true, email: acc.email }));
          notify(`Đã cập nhật hạn mức cho ${acc.email}.`);
          return res;
        } finally {
          syncingDesktopAccounts = false;
          renderDesktopAccounts();
        }
      }));
      acts.append(refreshBtn);
      card.append(acts);
      host.append(card);
    }
  }

  function renderDesktopStatus() {
    const box = $('gv-desktop-status');
    if (!box) return;
    if (checkingDesktop) {
      box.dataset.state = 'checking';
      box.textContent = 'Đang kiểm tra App Gemini Desktop…';
      return;
    }
    if (!desktopStatus) {
      box.dataset.state = 'idle';
      box.textContent = 'Bấm "↻ Kiểm tra" để xem trạng thái App Gemini Desktop.';
      return;
    }
    if (!desktopStatus.installed) {
      box.dataset.state = 'error';
      box.textContent = 'Chưa cài đặt App Gemini Desktop (Windows).';
      return;
    }
    if (!desktopStatus.running) {
      box.dataset.state = 'warning';
      box.textContent = 'App Gemini đã cài đặt nhưng chưa mở. Bấm "Mở App Gemini" (hoặc chạy hàng đợi sẽ tự mở).';
      return;
    }
    box.dataset.state = desktopStatus.hasComposer ? 'ready' : 'warning';
    const acc = desktopStatus.account || 'Đã mở cửa sổ';
    box.textContent = desktopStatus.hasComposer
      ? `✓ Đã kết nối · ${acc}`
      : `Đã mở · ${acc} (chưa thấy ô nhập — hãy đăng nhập nếu cần)`;
  }

  async function refreshDesktopStatus() {
    if (checkingDesktop || !window.studio.gvDesktopStatus) return;
    checkingDesktop = true;
    renderDesktopStatus();
    try {
      desktopStatus = await api(window.studio.gvDesktopStatus());
    } catch (err) {
      desktopStatus = { installed: false, running: false, error: err.message };
    } finally {
      checkingDesktop = false;
      renderDesktopStatus();
    }
  }

  function renderState() {
    const cfg = state.config || {};
    const isDesktop = cfg.executionMode === 'desktop';
    $('gv-scripts-dir').value = cfg.scriptsDir || '';
    $('gv-outputs-dir').value = cfg.outputsDir || '';
    $('gv-opt-watermark').checked = cfg.removeWatermark !== false;
    $('gv-opt-skip-existing').checked = cfg.skipExisting !== false;
    $('gv-opt-video-tool').checked = isDesktop ? Boolean(cfg.desktopUseVideoTool) : (cfg.useVideoTool !== false);
    $('gv-opt-telegram').checked = Boolean(cfg.telegramEnabled);
    const tgTokenEl = $('gv-tg-token');
    const tgChatEl = $('gv-tg-chat-id');
    if (document.activeElement !== tgTokenEl) tgTokenEl.value = cfg.telegramBotToken || '';
    if (document.activeElement !== tgChatEl) tgChatEl.value = cfg.telegramChatId || '';
    $('gv-title').textContent = isDesktop ? 'Gemini Video (App Gemini Desktop)' : 'Gemini Video (Song song đa profile)';
    $('gv-mode-desktop').classList.toggle('is-active', isDesktop);
    $('gv-mode-browser').classList.toggle('is-active', !isDesktop);
    $('gv-mode-desktop').setAttribute('aria-selected', String(isDesktop));
    $('gv-mode-browser').setAttribute('aria-selected', String(!isDesktop));
    $('gv-mode-desktop').disabled = Boolean(state.busy);
    $('gv-mode-browser').disabled = Boolean(state.busy);
    $('gv-desktop-box').hidden = !isDesktop;
    $('gv-browser-profiles-box').hidden = isDesktop;
    $('gv-profile-count').hidden = isDesktop;
    const taskModeEl = $('gv-opt-desktop-task-mode');
    taskModeEl.checked = Boolean(cfg.desktopTaskMode);
    taskModeEl.disabled = Boolean(state.busy);
    const extendEl = $('gv-opt-desktop-extend');
    if (extendEl) {
      extendEl.checked = cfg.desktopExtendContinuity !== false;
      extendEl.disabled = Boolean(state.busy || !cfg.desktopTaskMode);
    }
    const bgModeEl = $('gv-opt-desktop-bg-mode');
    bgModeEl.checked = cfg.desktopBackgroundMode !== false;
    bgModeEl.disabled = Boolean(state.busy);
    const autoRotateEl = $('gv-opt-desktop-auto-rotate');
    autoRotateEl.checked = cfg.desktopAutoRotateAccounts !== false;
    autoRotateEl.disabled = Boolean(state.busy);
    const bgTip = cfg.desktopBackgroundMode !== false
      ? ' Mẹo: nhấn Win + Tab, kéo App Gemini sang Desktop 2 (không thu nhỏ) để chạy nền 100% không nháy màn hình làm việc.'
      : '';
    $('gv-desktop-note').textContent = (cfg.desktopTaskMode
      ? 'Đang bật chế độ Nhiệm vụ: nếu App Gemini đang mở sẵn một luồng Nhiệm vụ thì sẽ nối tiếp luôn trong luồng đó; nếu chưa sẽ mở 1 luồng Nhiệm vụ mới cho toàn bộ hàng đợi.'
      : 'Chạy tuần tự qua App Gemini Desktop (Windows) — mỗi video mở hội thoại mới, tự tải MP4 và xóa watermark.') + bgTip;
    renderDesktopStatus();
    renderDesktopAccounts();

    const m = state.metrics || {};
    $('gv-m-total').textContent = String(m.total || 0);
    $('gv-m-running').textContent = String(m.running || 0);
    $('gv-m-completed').textContent = String(m.completed || 0);
    $('gv-m-pending').textContent = String((m.failed || 0) + (m.queued || 0) + (m.interrupted || 0));

    const label = RUN_LABEL[state.status] || state.status || 'Sẵn sàng';
    $('gv-global-pill').textContent = label;
    $('gv-banner').dataset.state = state.status || 'idle';
    $('gv-banner-title').textContent = label;
    const latestEvent = state.events?.length ? state.events[state.events.length - 1] : null;
    $('gv-banner-msg').textContent = latestEvent
      ? latestEvent.message
      : 'Chọn file kịch bản hoặc phân cảnh ở cột trái, tick profile cần chạy rồi bấm "Chạy hàng đợi".';

    $('gv-start-btn').hidden = Boolean(state.busy);
    $('gv-pause-btn').hidden = !state.busy;
    $('gv-retry-all-btn').hidden = Boolean(state.busy) || !((m.failed || 0) + (m.interrupted || 0) + (m.skipped || 0));

    const eventsEl = $('gv-events');
    const nextEventsText = state.events?.length
      ? state.events
        .slice(-120)
        .map(e => `[${String(e.time || '').slice(11, 19)}] [${String(e.level || 'info').toUpperCase()}] ${e.message}`)
        .join('\n')
      : 'Chưa có sự kiện.';
    if (nextEventsText !== lastEventsText) {
      const box = eventsEl.parentElement;
      const nearBottom = !lastEventsText || (box.scrollHeight - box.scrollTop - box.clientHeight <= 24);
      eventsEl.textContent = nextEventsText;
      lastEventsText = nextEventsText;
      if (nearBottom) {
        box.scrollTop = box.scrollHeight;
      }
    }

    renderProfiles();
    renderQueue();
    renderDetail();
  }

  async function loadSelectedFoldersOnly() {
    const seq = ++scanSeq;
    if (selectedFolders.size === 0) {
      catalog = {
        ...catalog,
        scripts: mergeCatalogScripts([]),
        warnings: []
      };
      pruneSelections();
      scanning = false;
      setReloadButtonsDisabled(false);
      renderFolders();
      renderCatalog();
      renderScenes();
      return;
    }
    scanning = true;
    setReloadButtonsDisabled(true);
    renderFolders();
    renderCatalog();
    try {
      const scanned = await api(window.studio.gvScanScripts({
        scriptsDir: state.config?.scriptsDir,
        outputsDir: state.config?.outputsDir,
        folders: [...selectedFolders]
      }));
      if (seq !== scanSeq) return;
      availableFolders = scanned.folders || availableFolders;
      syncFolderStatsFromScannedScripts(scanned.scripts || [], [...selectedFolders]);
      catalog = {
        ...scanned,
        scripts: mergeCatalogScripts(scanned.scripts || []),
        folders: availableFolders
      };
      pruneSelections();
    } catch (err) {
      if (seq === scanSeq) notify(err.message);
    } finally {
      if (seq === scanSeq) {
        scanning = false;
        setReloadButtonsDisabled(false);
        renderFolders();
        renderCatalog();
        renderScenes();
      }
    }
  }

  async function reloadCatalog({ silent = false } = {}) {
    const seq = ++scanSeq;
    scanning = true;
    setReloadButtonsDisabled(true);
    renderFolders();
    renderCatalog();
    try {
      const folderData = await api(window.studio.gvListScriptFolders({
        scriptsDir: state.config?.scriptsDir
      }));
      if (seq !== scanSeq) return;
      availableFolders = folderData.folders || [];
      foldersLoaded = true;
      void loadFolderStats(availableFolders.map(f => f.name));

      const validFolderSet = new Set(availableFolders.map(f => f.name));
      let pruned = false;
      for (const name of [...selectedFolders]) {
        if (!validFolderSet.has(name)) {
          selectedFolders.delete(name);
          pruned = true;
        }
      }
      if (pruned) void persistSelectedFolders();

      if (manualScripts.size > 0) {
        for (const [filePath] of [...manualScripts.entries()]) {
          try {
            const parsed = await api(window.studio.gvLoadScript({
              scriptPath: filePath,
              outputsDir: state.config?.outputsDir
            }));
            manualScripts.set(parsed.filePath, { ...parsed, category: 'Tệp lẻ', relativePath: parsed.fileName });
          } catch {
            manualScripts.delete(filePath);
          }
          if (seq !== scanSeq) return;
        }
      }

      if (selectedFolders.size === 0) {
        catalog = {
          scriptsDir: folderData.scriptsDir || state.config?.scriptsDir || '',
          outputsDir: state.config?.outputsDir || '',
          scripts: mergeCatalogScripts([]),
          categories: folderData.categories || [],
          folders: availableFolders,
          warnings: folderData.warnings || []
        };
      } else {
        const scanned = await api(window.studio.gvScanScripts({
          scriptsDir: state.config?.scriptsDir,
          outputsDir: state.config?.outputsDir,
          folders: [...selectedFolders]
        }));
        if (seq !== scanSeq) return;
        availableFolders = scanned.folders || availableFolders;
        catalog = {
          ...scanned,
          scripts: mergeCatalogScripts(scanned.scripts || []),
          folders: availableFolders
        };
      }
      pruneSelections();
      if (!silent) {
        notify(
          selectedFolders.size === 0
            ? `Đã tải lại ${availableFolders.length} thư mục (chưa chọn thư mục nào để nạp file JSON).`
            : `Đã tải lại ${catalog.scripts.length} file kịch bản từ ${selectedFolders.size} thư mục.`
        );
      }
    } catch (err) {
      if (seq === scanSeq) notify(err.message);
    } finally {
      if (seq === scanSeq) {
        scanning = false;
        setReloadButtonsDisabled(false);
        renderFolders();
        renderCatalog();
        renderScenes();
      }
    }
  }

  async function scanScripts() {
    await reloadCatalog({ silent: false });
  }

  async function refresh() {
    try {
      state = await api(window.studio.gvStatus());
      renderState();
    } catch (err) {
      notify(err.message);
    }
  }

  function schedulePoll() {
    clearInterval(pollTimer);
    pollTimer = setInterval(() => {
      if (document.body.dataset.view === 'geminivideo') {
        void refresh();
      }
    }, state.busy ? 1500 : 5000);
  }

  async function show() {
    window.workspaceUI?.storeDraft?.();
    document.body.dataset.view = 'geminivideo';
    for (const item of document.querySelectorAll('aside nav > div')) {
      item.classList.toggle('selected', item === nav);
    }
    $('app-route').textContent = 'WORKSPACE / GEMINI VIDEO';
    await refresh();
    if (state.config?.executionMode === 'desktop') void refreshDesktopStatus();
    if (!foldersLoaded || catalog.scriptsDir !== (state.config?.scriptsDir || '')) {
      syncSelectedFoldersFromConfig();
      await reloadCatalog({ silent: true });
    }
    schedulePoll();
  }

  nav.addEventListener('click', show);
  nav.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      show();
    }
  });

  $('gv-pick-scripts-dir').addEventListener('click', () => runAction(async () => {
    const pick = await api(window.studio.gvPickDir({ title: 'Chọn thư mục chứa kịch bản JSON', defaultPath: state.config?.scriptsDir }));
    if (pick.cancelled) return null;
    const next = await api(window.studio.gvConfig({ scriptsDir: pick.dir, selectedScriptFolders: [] }));
    state = next;
    selectedFolders.clear();
    folderStats = {};
    renderState();
    await reloadCatalog({ silent: true });
    return null;
  }));

  $('gv-pick-outputs-dir').addEventListener('click', () => runAction(async () => {
    const pick = await api(window.studio.gvPickDir({ title: 'Chọn thư mục tổng lưu video kết quả', defaultPath: state.config?.outputsDir }));
    if (pick.cancelled) return null;
    const next = await api(window.studio.gvConfig({ outputsDir: pick.dir }));
    state = next;
    folderStats = {};
    renderState();
    await reloadCatalog({ silent: true });
    return null;
  }));

  $('gv-rescan-btn').addEventListener('click', () => reloadCatalog({ silent: false }));
  $('gv-reload-scripts-btn').addEventListener('click', () => reloadCatalog({ silent: false }));
  $('gv-folders-clear-btn').addEventListener('click', () => {
    selectedFolders.clear();
    void persistSelectedFolders();
    void loadSelectedFoldersOnly();
  });

  $('gv-pick-file-btn').addEventListener('click', () => runAction(async () => {
    const pick = await api(window.studio.gvPickScript());
    if (pick.cancelled || !pick.files?.length) return null;
    for (const filePath of pick.files) {
      const parsed = await api(window.studio.gvLoadScript({ scriptPath: filePath, outputsDir: state.config?.outputsDir }));
      const item = { ...parsed, category: 'Tệp lẻ', relativePath: parsed.fileName };
      manualScripts.set(parsed.filePath, item);
      activeScriptPath = parsed.filePath;
      tickedScripts.add(parsed.filePath);
    }
    catalog = {
      ...catalog,
      scripts: mergeCatalogScripts((catalog.scripts || []).filter(s => s.category !== 'Tệp lẻ'))
    };
    renderCatalog();
    renderScenes();
    notify(`Đã nạp ${pick.files.length} file kịch bản.`);
    return null;
  }));

  for (const [id, key] of [
    ['gv-opt-watermark', 'removeWatermark'],
    ['gv-opt-skip-existing', 'skipExisting'],
    ['gv-opt-telegram', 'telegramEnabled']
  ]) {
    $(id).addEventListener('change', () => runAction(() => api(window.studio.gvConfig({ [key]: $(id).checked }))));
  }
  $('gv-tg-save-btn').addEventListener('click', () => runAction(async () => {
    const res = await api(window.studio.gvConfig({
      telegramBotToken: $('gv-tg-token').value.trim(),
      telegramChatId: $('gv-tg-chat-id').value.trim()
    }));
    notify('Đã lưu cấu hình Telegram Bot.');
    return res;
  }));
  $('gv-tg-test-btn').addEventListener('click', () => runAction(async () => {
    await api(window.studio.gvConfig({
      telegramBotToken: $('gv-tg-token').value.trim(),
      telegramChatId: $('gv-tg-chat-id').value.trim()
    }));
    await api(window.studio.gvTelegramTest());
    notify('Đã gửi tin nhắn kiểm tra tới Telegram!');
    return null;
  }));
  $('gv-opt-video-tool').addEventListener('change', () => {
    const key = state.config?.executionMode === 'desktop' ? 'desktopUseVideoTool' : 'useVideoTool';
    return runAction(() => api(window.studio.gvConfig({ [key]: $('gv-opt-video-tool').checked })));
  });

  $('gv-opt-desktop-task-mode').addEventListener('change', () => runAction(() => api(window.studio.gvConfig({ desktopTaskMode: $('gv-opt-desktop-task-mode').checked }))));
  $('gv-opt-desktop-extend').addEventListener('change', () => runAction(() => api(window.studio.gvConfig({ desktopExtendContinuity: $('gv-opt-desktop-extend').checked }))));
  $('gv-opt-desktop-bg-mode').addEventListener('change', () => runAction(() => api(window.studio.gvConfig({ desktopBackgroundMode: $('gv-opt-desktop-bg-mode').checked }))));
  $('gv-opt-desktop-auto-rotate').addEventListener('change', () => runAction(() => api(window.studio.gvConfig({ desktopAutoRotateAccounts: $('gv-opt-desktop-auto-rotate').checked }))));
  $('gv-desktop-scan-acc-btn').addEventListener('click', () => runAction(async () => {
    syncingDesktopAccounts = true;
    renderDesktopAccounts();
    try {
      const res = await api(window.studio.gvDesktopAccountsSync({ readUsage: false }));
      notify(`Đã quét ${res.desktopAccounts?.length || 0} tài khoản trên App Gemini.`);
      return res;
    } finally {
      syncingDesktopAccounts = false;
      renderDesktopAccounts();
    }
  }));
  $('gv-desktop-read-usage-btn').addEventListener('click', () => runAction(async () => {
    syncingDesktopAccounts = true;
    renderDesktopAccounts();
    try {
      notify('Đang đọc hạn mức từng tài khoản trên App Gemini…');
      const res = await api(window.studio.gvDesktopAccountsSync({ readUsage: true }));
      notify(`Đã cập nhật hạn mức cho ${res.desktopAccounts?.length || 0} tài khoản.`);
      void refreshDesktopStatus();
      return res;
    } finally {
      syncingDesktopAccounts = false;
      renderDesktopAccounts();
    }
  }));
  $('gv-mode-desktop').addEventListener('click', () => runAction(async () => {
    const res = await api(window.studio.gvConfig({ executionMode: 'desktop' }));
    void refreshDesktopStatus();
    return res;
  }));
  $('gv-mode-browser').addEventListener('click', () => runAction(() => api(window.studio.gvConfig({ executionMode: 'browser' }))));
  $('gv-check-desktop-btn').addEventListener('click', refreshDesktopStatus);
  $('gv-open-desktop-btn').addEventListener('click', () => runAction(async () => {
    const res = await api(window.studio.gvOpenDesktop());
    desktopStatus = res;
    renderDesktopStatus();
    notify('Đã mở App Gemini Desktop.');
    return null;
  }));

  $('gv-profiles-all').addEventListener('click', () => runAction(() => api(window.studio.gvConfig({ selectedProfileIds: (state.profiles || []).map(p => p.id) }))));
  $('gv-profiles-none').addEventListener('click', () => runAction(() => api(window.studio.gvConfig({ selectedProfileIds: [] }))));

  $('gv-script-search').addEventListener('input', renderCatalog);
  $('gv-scripts-select-missing').addEventListener('click', () => {
    const incomplete = getFilteredScripts().filter(s => (s.scenes || []).some(sc => !sc.exists));
    tickedScripts.clear();
    let missingCount = 0;
    for (const s of incomplete) {
      tickedScripts.add(s.filePath);
      missingCount += (s.scenes || []).filter(sc => !sc.exists).length;
    }
    const active = activeScript();
    if (active && incomplete.some(s => s.filePath === active.filePath)) {
      tickedScenes.clear();
      for (const sc of active.scenes || []) {
        if (!sc.exists) tickedScenes.add(sc.id);
      }
    }
    renderCatalog();
    renderScenes();
    notify(
      incomplete.length
        ? `Đã chọn ${incomplete.length} file có tổng ${missingCount} cảnh trống cần tạo.`
        : 'Không có phân cảnh nào đang trống cần tạo.'
    );
  });
  $('gv-scripts-select-all').addEventListener('click', () => {
    for (const s of getFilteredScripts()) tickedScripts.add(s.filePath);
    renderCatalog();
  });
  $('gv-scripts-clear-ticks').addEventListener('click', () => {
    tickedScripts.clear();
    renderCatalog();
  });

  $('gv-scenes-all').addEventListener('click', () => {
    const sc = activeScript();
    if (!sc) return;
    for (const s of sc.scenes) tickedScenes.add(s.id);
    renderScenes();
  });
  $('gv-scenes-missing').addEventListener('click', () => {
    const sc = activeScript();
    if (!sc) return;
    tickedScenes.clear();
    for (const s of sc.scenes) if (!s.exists) tickedScenes.add(s.id);
    renderScenes();
  });
  $('gv-scenes-none').addEventListener('click', () => {
    tickedScenes.clear();
    renderScenes();
  });

  $('gv-enqueue-missing-btn').addEventListener('click', () => runAction(async () => {
    const targetScripts = tickedScripts.size > 0
      ? (catalog.scripts || []).filter(s => tickedScripts.has(s.filePath))
      : getFilteredScripts();
    const refs = collectMissingSceneRefs(targetScripts);
    if (!refs.length) throw new Error('Không có phân cảnh nào đang trống cần tạo.');
    const res = await api(window.studio.gvEnqueue({ scenes: refs }));
    notify(`Đã thêm ${res.added} cảnh trống vào hàng đợi${res.skippedDup ? ` (bỏ qua ${res.skippedDup} cảnh đã có trong hàng đợi)` : ''}.`);
    return res;
  }));

  $('gv-enqueue-scripts-btn').addEventListener('click', () => runAction(async () => {
    const paths = [...tickedScripts];
    if (!paths.length) throw new Error('Hãy tick ít nhất một file kịch bản JSON.');
    const res = await api(window.studio.gvEnqueue({ scriptPaths: paths }));
    notify(`Đã thêm ${res.added} phân cảnh từ ${paths.length} file.`);
    return res;
  }));

  $('gv-enqueue-scenes-btn').addEventListener('click', () => runAction(async () => {
    const script = activeScript();
    if (!script) throw new Error('Hãy chọn một file kịch bản.');
    const ids = [...tickedScenes];
    if (!ids.length) throw new Error('Hãy tick ít nhất một phân cảnh.');
    const res = await api(window.studio.gvEnqueue({
      scenes: ids.map(sceneId => ({ scriptPath: script.filePath, sceneId }))
    }));
    notify(`Đã thêm ${res.added} phân cảnh từ ${script.fileName}.`);
    return res;
  }));

  $('gv-start-btn').addEventListener('click', () => runAction(async () => {
    const res = await api(window.studio.gvStart({ profileIds: state.config?.selectedProfileIds || [] }));
    schedulePoll();
    return res;
  }));
  $('gv-pause-btn').addEventListener('click', () => runAction(() => api(window.studio.gvPause())));
  $('gv-retry-all-btn').addEventListener('click', () => runAction(() => api(window.studio.gvRetry({}))));
  $('gv-open-outputs-btn').addEventListener('click', () => runAction(() => api(window.studio.gvOpenOutput({ mode: 'folder', target: state.config?.outputsDir }))));

  $('gv-queue-search').addEventListener('input', renderQueue);
  $('gv-queue-filter').addEventListener('change', renderQueue);
  $('gv-clear-finished-btn').addEventListener('click', () => runAction(() => api(window.studio.gvClear('finished'))));
  $('gv-clear-all-btn').addEventListener('click', () => runAction(() => api(window.studio.gvClear('all'))));

  window.geminiVideoUI = { show, refresh, scanScripts };
})();

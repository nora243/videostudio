(() => {
  const $ = id => document.getElementById(id);
  const el = (tag, text, cls) => {
    const n = document.createElement(tag);
    if (text !== undefined && text !== null) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  };

  const STATUS_LABELS = {
    queued: 'Chờ đăng',
    running: 'Đang đăng',
    completed: 'Hoàn tất',
    failed: 'Lỗi',
    interrupted: 'Gián đoạn',
    skipped: 'Bỏ qua'
  };
  const RUN_STATUS_LABELS = {
    idle: 'Sẵn sàng',
    running: 'Đang đăng video…',
    waiting_interval: 'Đang giãn cách tự nhiên…',
    paused: 'Đã tạm dừng',
    pausing: 'Đang tạm dừng…',
    completed: 'Hoàn tất',
    completed_with_errors: 'Hoàn tất (có lỗi)',
    cancelled: 'Đã kết thúc'
  };
  const MODE_LABELS = {
    post: 'Đăng ngay',
    draft: 'Lưu nháp',
    schedule: 'Lên lịch',
    dry_run: 'Chạy thử'
  };
  const VIS_LABELS = {
    public: 'Công khai',
    unlisted: 'Không công khai',
    friends: 'Bạn bè',
    private: 'Riêng tư'
  };
  const PLATFORM_SHORT = {
    tiktok: 'TikTok',
    youtube: 'YouTube',
    facebook: 'Facebook'
  };

  const nav = el('div', '↗   Đăng đa kênh');
  nav.id = 'publish-nav';
  nav.role = 'button';
  nav.tabIndex = 0;
  document.querySelector('aside nav').append(nav);

  const section = el('section');
  section.id = 'publish-section';
  section.innerHTML = `
    <div class="pub-head">
      <div>
        <div class="eyebrow">PHÂN PHỐI &amp; XUẤT BẢN ĐA KÊNH</div>
        <h1>Đăng đa kênh</h1>
      </div>
      <div class="pub-head-right">
        <span id="pub-global-pill" class="status-pill">Sẵn sàng</span>
      </div>
    </div>

    <div id="pub-platforms" class="pub-platforms" role="tablist" aria-label="Chọn nền tảng đăng bài"></div>

    <div id="pub-coming-soon" class="pub-coming-soon" hidden>
      <h2 id="pub-coming-title">Đang phát triển</h2>
      <p id="pub-coming-desc"></p>
      <p>File JSON đa kênh đã có sẵn trường <code>facebook</code> nên khi mở khóa kênh này bạn có thể dùng ngay cùng danh sách video.</p>
      <div class="pub-btn-row">
        <button id="pub-back-all" class="secondary">← Quay về Đa kênh (TikTok + YouTube)</button>
      </div>
    </div>

    <div id="pub-active-area">
      <div id="pub-banner" class="pub-banner" data-state="ready">
        <div class="pub-banner-main">
          <strong id="pub-banner-title">Sẵn sàng đăng tự động lên TikTok &amp; YouTube Shorts</strong>
          <span id="pub-banner-msg">Cùng 1 file JSON có thể đăng đồng thời lên TikTok và YouTube Shorts trên 2 profile trình duyệt riêng biệt.</span>
          <progress id="pub-banner-progress" class="pub-banner-progress" max="100" value="0" hidden></progress>
        </div>
        <div class="pub-banner-actions">
          <button id="pub-skip-wait" class="secondary" hidden>⏭ Bỏ qua chờ · chạy ngay</button>
          <button id="pub-banner-resume" class="secondary" hidden>▶ Tiếp tục</button>
          <button id="pub-banner-retry-all" class="secondary" hidden>↻ Thử lại lỗi</button>
          <button id="pub-banner-pause" class="secondary" hidden>⏸ Tạm dừng</button>
        </div>
      </div>

      <div class="pub-workbench">
        <div class="pub-left">
          <article class="pub-card">
            <h2>1. Tài khoản &amp; Profile theo kênh</h2>

            <div id="pub-acc-tiktok" class="pub-account-block">
              <div class="pub-account-head">
                <span><span class="pub-channel-tag" data-platform="tiktok">TikTok</span>TikTok Studio</span>
              </div>
              <select id="pub-profile-tiktok" aria-label="Profile TikTok"></select>
              <div class="pub-btn-row">
                <button id="pub-check-tiktok" class="secondary">Kiểm tra</button>
                <button id="pub-open-tiktok" class="secondary">Mở Studio</button>
                <button id="pub-login-tiktok" class="quiet-button" title="Mở Chrome sạch để đăng nhập TikTok">Đăng nhập sạch</button>
              </div>
            </div>

            <div id="pub-acc-youtube" class="pub-account-block">
              <div class="pub-account-head">
                <span><span class="pub-channel-tag" data-platform="youtube">YouTube</span>YouTube Shorts</span>
              </div>
              <select id="pub-profile-youtube" aria-label="Profile YouTube"></select>
              <div class="pub-btn-row">
                <button id="pub-check-youtube" class="secondary">Kiểm tra</button>
                <button id="pub-open-youtube" class="secondary">Mở Studio</button>
                <button id="pub-login-youtube" class="quiet-button" title="Mở Chrome sạch để đăng nhập YouTube">Đăng nhập sạch</button>
              </div>
            </div>

            <div id="pub-acc-facebook" class="pub-account-block">
              <div class="pub-account-head">
                <span><span class="pub-channel-tag" data-platform="facebook">Facebook</span>Facebook Reels (Fanpage)</span>
              </div>
              <select id="pub-profile-facebook" aria-label="Profile Facebook"></select>
              <div class="pub-btn-row">
                <button id="pub-check-facebook" class="secondary">Kiểm tra</button>
                <button id="pub-open-facebook" class="secondary">Mở Business Suite</button>
                <button id="pub-login-facebook" class="quiet-button" title="Mở Chrome sạch để đăng nhập Facebook">Đăng nhập sạch</button>
              </div>
            </div>

            <p id="pub-session-note" class="pub-note" role="status">Chọn profile cho từng kênh (TikTok: hunterhearshort@gmail.com · YouTube &amp; Facebook: hoangson.hut@gmail.com).</p>
          </article>

          <article class="pub-card">
            <h2>2. Danh sách video (JSON đa kênh)</h2>
            <div class="pub-btn-row">
              <button id="pub-sample" class="secondary">↓ Tải JSON mẫu (TT + YT)</button>
              <button id="pub-import">↑ Nhập file JSON</button>
            </div>
            <label>Chế độ thực thi
              <select id="pub-mode-override">
                <option value="">Theo từng video trong file JSON</option>
                <option value="post">Đăng / Xuất bản ngay tất cả (Post)</option>
                <option value="draft">Lưu bản nháp tất cả (Draft)</option>
                <option value="dry_run">Chạy thử không đăng (Dry run)</option>
              </select>
            </label>
            <div id="pub-tiktok-sched-box" class="pub-schedule-box">
              <label class="pub-check-inline">
                <input id="pub-tt-sched-enabled" type="checkbox">
                Lên lịch đăng bài trên TikTok Studio (tối đa 4 video/ngày)
              </label>
              <div id="pub-tt-sched-fields" class="pub-schedule-fields" hidden>
                <div class="pub-pacing-grid">
                  <label>Tối đa video / ngày
                    <input id="pub-tt-sched-max" type="number" min="1" max="12" value="4">
                  </label>
                  <label>Ngày bắt đầu (trống = hôm nay)
                    <input id="pub-tt-sched-start" type="date">
                  </label>
                </div>
                <label>Khung giờ đăng TikTok (phút chia hết 5)
                  <input id="pub-tt-sched-slots" type="text" value="08:00, 12:00, 16:00, 20:00" placeholder="08:00, 12:00, 16:00, 20:00">
                </label>
                <p id="pub-tt-sched-summary" class="pub-note"></p>
              </div>
            </div>

            <div id="pub-youtube-sched-box" class="pub-schedule-box">
              <label class="pub-check-inline">
                <input id="pub-yt-sched-enabled" type="checkbox">
                Lên lịch đăng bài trên YouTube Studio (tối đa 6 video/ngày)
              </label>
              <div id="pub-yt-sched-fields" class="pub-schedule-fields" hidden>
                <div class="pub-pacing-grid">
                  <label>Tối đa video / ngày
                    <input id="pub-yt-sched-max" type="number" min="1" max="24" value="6">
                  </label>
                  <label>Ngày bắt đầu (trống = hôm nay)
                    <input id="pub-yt-sched-start" type="date">
                  </label>
                </div>
                <label>Khung giờ đăng YouTube (phút chia hết 15)
                  <input id="pub-yt-sched-slots" type="text" value="08:00, 11:00, 14:00, 17:00, 20:00, 23:00" placeholder="08:00, 11:00, 14:00, 17:00, 20:00, 23:00">
                </label>
                <p id="pub-yt-sched-summary" class="pub-note"></p>
              </div>
            </div>

            <div id="pub-facebook-sched-box" class="pub-schedule-box">
              <label class="pub-check-inline">
                <input id="pub-fb-sched-enabled" type="checkbox">
                Lên lịch đăng bài trên Facebook Reels (tối đa 6 video/ngày)
              </label>
              <div id="pub-fb-sched-fields" class="pub-schedule-fields" hidden>
                <div class="pub-pacing-grid">
                  <label>Tối đa video / ngày
                    <input id="pub-fb-sched-max" type="number" min="1" max="24" value="6">
                  </label>
                  <label>Ngày bắt đầu (trống = hôm nay)
                    <input id="pub-fb-sched-start" type="date">
                  </label>
                </div>
                <label>Khung giờ đăng Facebook (cách nhau dấu phẩy)
                  <input id="pub-fb-sched-slots" type="text" value="08:00, 11:00, 14:00, 17:00, 20:00, 23:00" placeholder="08:00, 11:00, 14:00, 17:00, 20:00, 23:00">
                </label>
                <p id="pub-fb-sched-summary" class="pub-note"></p>
              </div>
            </div>
            <div id="pub-validation" class="pub-validation" hidden></div>
            <div class="pub-btn-row">
              <button id="pub-start" disabled>▶ Bắt đầu đăng</button>
              <button id="pub-resume" class="secondary" hidden>▶ Tiếp tục</button>
              <button id="pub-pause" class="secondary" hidden>⏸ Tạm dừng</button>
              <button id="pub-cancel" class="quiet-button" hidden>Kết thúc</button>
              <button id="pub-clear" class="quiet-button" hidden>Xóa lô</button>
            </div>
            <p id="pub-feedback" class="pub-note" role="status"></p>
          </article>

          <article class="pub-card">
            <h2>3. Kịch bản giãn cách &amp; thao tác tay</h2>
            <label>Hồ sơ nhịp thao tác
              <select id="pub-pacing-preset">
                <option value="natural">Tự nhiên như thao tác tay (Khuyên dùng)</option>
                <option value="fast_safe">Nhanh vừa phải (test / đăng nhanh)</option>
                <option value="cautious">Cẩn trọng (kênh mới / đăng dày)</option>
                <option value="custom">Tùy chỉnh chi tiết</option>
              </select>
            </label>
            <div class="pub-pacing-grid">
              <label>Giãn cách giữa 2 video (giây)
                <div class="pub-range-pair">
                  <input id="pub-delay-min" type="number" min="0" max="86400" placeholder="Min">
                  <input id="pub-delay-max" type="number" min="0" max="86400" placeholder="Max">
                </div>
              </label>
              <label>Tốc độ gõ phím (ms/ký tự)
                <div class="pub-range-pair">
                  <input id="pub-type-min" type="number" min="10" max="2000" placeholder="Min">
                  <input id="pub-type-max" type="number" min="10" max="2000" placeholder="Max">
                </div>
              </label>
              <label>Trễ giữa các thao tác (ms)
                <div class="pub-range-pair">
                  <input id="pub-act-min" type="number" min="100" max="30000" placeholder="Min">
                  <input id="pub-act-max" type="number" min="100" max="30000" placeholder="Max">
                </div>
              </label>
              <label>Xem lại trước khi bấm Đăng (giây)
                <div class="pub-range-pair">
                  <input id="pub-rev-min" type="number" min="0" max="300" placeholder="Min">
                  <input id="pub-rev-max" type="number" min="0" max="300" placeholder="Max">
                </div>
              </label>
              <label>Nghỉ dài sau mỗi N video (0 = tắt)
                <input id="pub-break-every" type="number" min="0" max="100">
              </label>
              <label>Thời gian nghỉ dài (giây)
                <div class="pub-range-pair">
                  <input id="pub-break-min" type="number" min="0" max="86400" placeholder="Min">
                  <input id="pub-break-max" type="number" min="0" max="86400" placeholder="Max">
                </div>
              </label>
            </div>
            <label class="pub-check-inline">
              <input id="pub-window-enabled" type="checkbox">
              Chỉ đăng trong khung giờ hoạt động
            </label>
            <div class="pub-range-pair">
              <label>Từ giờ<input id="pub-window-start" type="time" value="08:00"></label>
              <label>Đến giờ<input id="pub-window-end" type="time" value="23:00"></label>
            </div>
            <p id="pub-pacing-summary" class="pub-note"></p>
          </article>
        </div>

        <div class="pub-right">
          <div class="pub-metrics">
            <div class="pub-metric"><span>Hoàn tất</span><strong id="pub-m-done">0 / 0</strong></div>
            <div class="pub-metric"><span>Đang xử lý</span><strong id="pub-m-running">0</strong></div>
            <div class="pub-metric"><span>Chờ đăng</span><strong id="pub-m-queued">0</strong></div>
            <div class="pub-metric"><span>Lỗi / bỏ qua</span><strong id="pub-m-issues">0</strong></div>
          </div>

          <section class="pub-queue-panel">
            <div class="pub-queue-toolbar">
              <input id="pub-search" type="search" placeholder="Tìm theo tên video, mô tả, hashtag hoặc kênh…">
              <select id="pub-filter" aria-label="Lọc trạng thái video">
                <option value="all">Tất cả trạng thái</option>
                <option value="queued">Chờ đăng</option>
                <option value="running">Đang đăng</option>
                <option value="completed">Hoàn tất</option>
                <option value="issues">Lỗi / Gián đoạn / Bỏ qua</option>
              </select>
            </div>
            <div class="pub-table-wrap">
              <table class="pub-table">
                <thead>
                  <tr>
                    <th>Kênh &amp; Video</th>
                    <th>Mô tả / Tiêu đề</th>
                    <th>Cấu hình</th>
                    <th>Trạng thái</th>
                    <th>Thao tác</th>
                  </tr>
                </thead>
                <tbody id="pub-rows"></tbody>
              </table>
              <div id="pub-empty" class="pub-empty">Chưa có danh sách video. Hãy bấm <strong>Tải JSON mẫu (TT + YT)</strong> hoặc <strong>Nhập file JSON</strong> để nạp hàng đợi đăng đa kênh.</div>
            </div>
          </section>

          <div class="pub-bottom">
            <section class="pub-subpanel">
              <div class="pub-subpanel-head"><h3>Chi tiết tác vụ đang chọn</h3></div>
              <div id="pub-detail" class="pub-subpanel-body">Chọn một dòng trong bảng trên để xem đầy đủ tiêu đề, mô tả, thẻ từ khóa, profile và đường dẫn video.</div>
            </section>
            <section class="pub-subpanel">
              <div class="pub-subpanel-head">
                <h3>Nhật ký thao tác trực tiếp</h3>
                <button id="pub-export-logs" class="text-button">Xuất log</button>
              </div>
              <div class="pub-subpanel-body"><pre id="pub-events" class="pub-events"></pre></div>
            </section>
          </div>
        </div>
      </div>
    </div>
  `;
  document.querySelector('main').append(section);

  let state = null;
  let selectedTab = 'all';
  let selectedItemId = null;
  let working = false;
  let polling = false;
  let pacingDirty = false;
  let scheduleDirty = false;
  let ytScheduleDirty = false;
  let fbScheduleDirty = false;
  const userPickedProfile = { tiktok: false, youtube: false, facebook: false };

  async function api(promise) {
    const r = await promise;
    if (!r.ok) throw new Error(r.error);
    return r.data;
  }

  function formatDuration(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const rem = s % 60;
    if (h > 0) return `${h}g ${String(m).padStart(2, '0')}p ${String(rem).padStart(2, '0')}s`;
    if (m > 0) return `${m}p ${String(rem).padStart(2, '0')}s`;
    return `${rem}s`;
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes)) return '';
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${bytes} B`;
  }

  function readProfileMap() {
    return {
      tiktok: $('pub-profile-tiktok').value || null,
      youtube: $('pub-profile-youtube').value || null,
      facebook: $('pub-profile-facebook').value || null
    };
  }

  function targetPlatformsForTab() {
    if (selectedTab === 'tiktok') return ['tiktok'];
    if (selectedTab === 'youtube') return ['youtube'];
    if (selectedTab === 'facebook') return ['facebook'];
    return ['tiktok', 'youtube', 'facebook'];
  }

  function writePacingToForm(p) {
    if (!p) return;
    $('pub-pacing-preset').value = p.preset || 'natural';
    $('pub-delay-min').value = p.delayBetweenVideosSec?.[0] ?? 180;
    $('pub-delay-max').value = p.delayBetweenVideosSec?.[1] ?? 420;
    $('pub-type-min').value = p.typingDelayMs?.[0] ?? 45;
    $('pub-type-max').value = p.typingDelayMs?.[1] ?? 130;
    $('pub-act-min').value = p.actionDelayMs?.[0] ?? 900;
    $('pub-act-max').value = p.actionDelayMs?.[1] ?? 2600;
    $('pub-rev-min').value = p.reviewBeforePostSec?.[0] ?? 4;
    $('pub-rev-max').value = p.reviewBeforePostSec?.[1] ?? 10;
    $('pub-break-every').value = p.longBreakEvery ?? 4;
    $('pub-break-min').value = p.longBreakSec?.[0] ?? 600;
    $('pub-break-max').value = p.longBreakSec?.[1] ?? 1200;
    $('pub-window-enabled').checked = Boolean(p.activeWindow?.enabled);
    $('pub-window-start').value = p.activeWindow?.start || '08:00';
    $('pub-window-end').value = p.activeWindow?.end || '23:00';
    updatePacingSummary();
  }

  function readPacingFromForm() {
    const pair = (a, b, fallback) => {
      const lo = Number($(a).value);
      const hi = Number($(b).value);
      if (!Number.isFinite(lo) || !Number.isFinite(hi)) return fallback;
      return [Math.min(lo, hi), Math.max(lo, hi)];
    };
    return {
      preset: $('pub-pacing-preset').value || 'custom',
      delayBetweenVideosSec: pair('pub-delay-min', 'pub-delay-max', [180, 420]),
      typingDelayMs: pair('pub-type-min', 'pub-type-max', [45, 130]),
      actionDelayMs: pair('pub-act-min', 'pub-act-max', [900, 2600]),
      reviewBeforePostSec: pair('pub-rev-min', 'pub-rev-max', [4, 10]),
      longBreakEvery: Math.max(0, Number($('pub-break-every').value) || 0),
      longBreakSec: pair('pub-break-min', 'pub-break-max', [600, 1200]),
      activeWindow: {
        enabled: $('pub-window-enabled').checked,
        start: $('pub-window-start').value || '08:00',
        end: $('pub-window-end').value || '23:00'
      }
    };
  }

  function writeScheduleToForm(cfg) {
    const c = cfg || { enabled: false, maxPerDay: 4, slots: ['08:00', '12:00', '16:00', '20:00'], startDate: null };
    $('pub-tt-sched-enabled').checked = Boolean(c.enabled);
    $('pub-tt-sched-max').value = c.maxPerDay ?? 4;
    $('pub-tt-sched-slots').value = Array.isArray(c.slots) && c.slots.length ? c.slots.join(', ') : '08:00, 12:00, 16:00, 20:00';
    $('pub-tt-sched-start').value = c.startDate || '';
    $('pub-tt-sched-fields').hidden = !$('pub-tt-sched-enabled').checked;
  }

  function readScheduleFromForm() {
    const enabled = $('pub-tt-sched-enabled').checked;
    const maxPerDay = Math.max(1, Math.min(12, Math.round(Number($('pub-tt-sched-max').value) || 4)));
    const slots = String($('pub-tt-sched-slots').value || '')
      .split(/[,;\s]+/)
      .map(s => s.trim())
      .filter(Boolean);
    const startDate = $('pub-tt-sched-start').value || null;
    return {
      enabled,
      maxPerDay,
      slots: slots.length ? slots : ['08:00', '12:00', '16:00', '20:00'],
      startDate
    };
  }

  function writeYoutubeScheduleToForm(cfg) {
    const c = cfg || { enabled: false, maxPerDay: 6, slots: ['08:00', '11:00', '14:00', '17:00', '20:00', '23:00'], startDate: null };
    $('pub-yt-sched-enabled').checked = Boolean(c.enabled);
    $('pub-yt-sched-max').value = c.maxPerDay ?? 6;
    $('pub-yt-sched-slots').value = Array.isArray(c.slots) && c.slots.length ? c.slots.join(', ') : '08:00, 11:00, 14:00, 17:00, 20:00, 23:00';
    $('pub-yt-sched-start').value = c.startDate || '';
    $('pub-yt-sched-fields').hidden = !$('pub-yt-sched-enabled').checked;
  }

  function readYoutubeScheduleFromForm() {
    const enabled = $('pub-yt-sched-enabled').checked;
    const maxPerDay = Math.max(1, Math.min(24, Math.round(Number($('pub-yt-sched-max').value) || 6)));
    const slots = String($('pub-yt-sched-slots').value || '')
      .split(/[,;\s]+/)
      .map(s => s.trim())
      .filter(Boolean);
    const startDate = $('pub-yt-sched-start').value || null;
    return {
      enabled,
      maxPerDay,
      slots: slots.length ? slots : ['08:00', '11:00', '14:00', '17:00', '20:00', '23:00'],
      startDate
    };
  }

  function writeFacebookScheduleToForm(cfg) {
    const c = cfg || { enabled: false, maxPerDay: 6, slots: ['08:00', '11:00', '14:00', '17:00', '20:00', '23:00'], startDate: null };
    $('pub-fb-sched-enabled').checked = Boolean(c.enabled);
    $('pub-fb-sched-max').value = c.maxPerDay ?? 6;
    $('pub-fb-sched-slots').value = Array.isArray(c.slots) && c.slots.length ? c.slots.join(', ') : '08:00, 11:00, 14:00, 17:00, 20:00, 23:00';
    $('pub-fb-sched-start').value = c.startDate || '';
    $('pub-fb-sched-fields').hidden = !$('pub-fb-sched-enabled').checked;
  }

  function readFacebookScheduleFromForm() {
    const enabled = $('pub-fb-sched-enabled').checked;
    const maxPerDay = Math.max(1, Math.min(24, Math.round(Number($('pub-fb-sched-max').value) || 6)));
    const slots = String($('pub-fb-sched-slots').value || '')
      .split(/[,;\s]+/)
      .map(s => s.trim())
      .filter(Boolean);
    const startDate = $('pub-fb-sched-start').value || null;
    return {
      enabled,
      maxPerDay,
      slots: slots.length ? slots : ['08:00', '11:00', '14:00', '17:00', '20:00', '23:00'],
      startDate
    };
  }

  function previewScheduleSlots(count, cfg, { platform = 'tiktok' } = {}) {
    if (!cfg?.enabled || count <= 0) return { ok: true, slots: [] };
    const isYt = platform === 'youtube';
    const isFb = platform === 'facebook';
    const minuteStep = isYt ? 15 : isFb ? 1 : 5;
    const maxDays = isYt ? 365 : isFb ? 29 : 10;
    const leadMins = isFb ? 25 : 20;
    const labelName = isYt ? 'YouTube Studio' : isFb ? 'Meta Business Suite (Facebook)' : 'TikTok Studio';
    const parsed = [];
    for (const raw of cfg.slots || []) {
      const m = /^(\d{1,2})(?::(\d{2})|h(\d{2})?)?$/i.exec(String(raw).trim());
      if (!m) return { ok: false, error: `Khung giờ không hợp lệ: "${raw}". Dùng HH:mm (vd 08:00).`, slots: [] };
      const hh = Number(m[1]);
      const mm = m[2] !== undefined ? Number(m[2]) : m[3] !== undefined ? Number(m[3]) : 0;
      if (hh < 0 || hh > 23 || mm < 0 || mm > 59 || (minuteStep > 1 && mm % minuteStep !== 0)) {
        return { ok: false, error: `${labelName} yêu cầu phút chia hết cho ${minuteStep} (00, ${String(minuteStep).padStart(2, '0')}…); "${raw}" không hợp lệ.`, slots: [] };
      }
      const label = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
      if (!parsed.some(p => p.label === label)) parsed.push({ hh, mm, mins: hh * 60 + mm, label });
    }
    parsed.sort((a, b) => a.mins - b.mins);
    const now = new Date();
    const earliest = now.getTime() + leadMins * 60 * 1000;
    const latest = now.getTime() + maxDays * 24 * 60 * 60 * 1000 - 10 * 60 * 1000;
    let base = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    if (cfg.startDate && /^\d{4}-\d{2}-\d{2}$/.test(cfg.startDate)) {
      const [y, mo, d] = cfg.startDate.split('-').map(Number);
      const chosen = new Date(y, mo - 1, d, 0, 0, 0, 0);
      if (chosen.getTime() > base.getTime()) base = chosen;
    }
    const out = [];
    for (let dayOffset = 0; dayOffset <= maxDays + 1 && out.length < count; dayOffset++) {
      const day = new Date(base.getFullYear(), base.getMonth(), base.getDate() + dayOffset, 0, 0, 0, 0);
      let usedToday = 0;
      for (const s of parsed) {
        if (out.length >= count || usedToday >= cfg.maxPerDay) break;
        const dt = new Date(day.getFullYear(), day.getMonth(), day.getDate(), s.hh, s.mm, 0, 0);
        if (dt.getTime() < earliest || dt.getTime() > latest) continue;
        usedToday++;
        out.push({
          iso: dt.toISOString(),
          display: `${s.label} · ${String(dt.getDate()).padStart(2, '0')}/${String(dt.getMonth() + 1).padStart(2, '0')}`
        });
      }
    }
    if (out.length < count) {
      return { ok: false, error: `${labelName} chỉ cho hẹn tối đa ${maxDays} ngày tới (đủ ${out.length}/${count} video).`, slots: out };
    }
    return { ok: true, slots: out };
  }

  function updatePacingSummary() {
    const p = readPacingFromForm();
    const parts = [
      `Giãn cách ${formatDuration(p.delayBetweenVideosSec[0])} – ${formatDuration(p.delayBetweenVideosSec[1])}/video`,
      `gõ ${p.typingDelayMs[0]}–${p.typingDelayMs[1]}ms/ký tự`,
      `xem lại ${p.reviewBeforePostSec[0]}–${p.reviewBeforePostSec[1]}s`
    ];
    if (p.longBreakEvery > 0) {
      parts.push(`nghỉ dài ${formatDuration(p.longBreakSec[0])}–${formatDuration(p.longBreakSec[1])} sau mỗi ${p.longBreakEvery} video`);
    }
    if (p.activeWindow.enabled) {
      parts.push(`chỉ đăng ${p.activeWindow.start}–${p.activeWindow.end}`);
    }
    $('pub-pacing-summary').textContent = parts.join(' · ') + '.';
  }

  function setFeedback(text, kind = '') {
    const node = $('pub-feedback');
    node.textContent = text || '';
    node.className = 'pub-note' + (kind ? ` is-${kind}` : '');
  }

  function setSessionNote(text, kind = '') {
    const node = $('pub-session-note');
    node.textContent = text || '';
    node.className = 'pub-note' + (kind ? ` is-${kind}` : '');
  }

  async function runAction(fn, okMessage = null) {
    if (working) return;
    working = true;
    render();
    try {
      const result = await fn();
      if (okMessage) setFeedback(okMessage, 'ok');
      return result;
    } catch (e) {
      setFeedback(e.message, 'error');
    } finally {
      working = false;
      await refresh(true);
    }
  }

  function renderPlatforms() {
    const host = $('pub-platforms');
    host.replaceChildren();
    const serverPlatforms = state?.platforms || [
      { id: 'tiktok', name: 'TikTok Studio', active: true },
      { id: 'youtube', name: 'YouTube Shorts', active: true },
      { id: 'facebook', name: 'Facebook Reels', active: true }
    ];
    const tabs = [
      { id: 'all', name: 'Đa kênh (TT + YT + FB)', active: true, badge: '3 kênh' },
      ...serverPlatforms.map(p => ({ ...p, badge: p.active ? 'Sẵn sàng' : 'Sắp hỗ trợ' }))
    ];
    for (const p of tabs) {
      const btn = el('button', null, 'pub-platform-tab' + (p.id === selectedTab ? ' is-active' : ''));
      btn.type = 'button';
      btn.role = 'tab';
      btn.setAttribute('aria-selected', String(p.id === selectedTab));
      btn.append(
        el('span', p.name),
        el('span', p.badge, 'pub-platform-badge' + (p.active ? ' is-live' : ''))
      );
      btn.onclick = () => {
        selectedTab = p.id;
        render();
      };
      host.append(btn);
    }

    const activeTab = tabs.find(p => p.id === selectedTab) || tabs[0];
    const isLive = Boolean(activeTab?.active);
    $('pub-coming-soon').hidden = isLive;
    $('pub-active-area').hidden = !isLive;
    if (!isLive && activeTab) {
      $('pub-coming-title').textContent = `${activeTab.name} — Sắp hỗ trợ`;
      $('pub-coming-desc').textContent = activeTab.description || 'Kênh này sẽ được bổ sung vào cùng giao diện Đăng đa kênh.';
    }

    $('pub-acc-tiktok').hidden = selectedTab !== 'all' && selectedTab !== 'tiktok';
    $('pub-acc-youtube').hidden = selectedTab !== 'all' && selectedTab !== 'youtube';
    $('pub-acc-facebook').hidden = selectedTab !== 'all' && selectedTab !== 'facebook';
    $('pub-tiktok-sched-box').hidden = selectedTab !== 'all' && selectedTab !== 'tiktok';
    $('pub-youtube-sched-box').hidden = selectedTab !== 'all' && selectedTab !== 'youtube';
    $('pub-facebook-sched-box').hidden = selectedTab !== 'all' && selectedTab !== 'facebook';
  }

  function fillProfileSelect(select, profiles, preferredId, fallbackPattern) {
    const sig = profiles.map(p => `${p.id}:${p.name}`).join('|');
    if (select.dataset.sig !== sig) {
      select.dataset.sig = sig;
      select.replaceChildren();
      for (const p of profiles) {
        const opt = el('option', `${p.name}${p.email ? ` (${p.email})` : ''}`);
        opt.value = p.id;
        select.append(opt);
      }
    }
    if (preferredId && profiles.some(p => p.id === preferredId)) {
      select.value = preferredId;
    } else if (!select.value) {
      const matched = fallbackPattern ? profiles.find(p => fallbackPattern.test(p.name)) : null;
      if (matched) select.value = matched.id;
      else if (state?.activeProfileId) select.value = state.activeProfileId;
    }
  }

  function renderProfiles() {
    const profiles = state?.profiles || [];
    if (!profiles.length) return;
    const planProfiles = state?.pendingPlan?.resolvedProfiles || {};
    const runProfiles = state?.run?.profiles || {};

    if (!userPickedProfile.tiktok) {
      const pref = runProfiles.tiktok?.id || planProfiles.tiktok?.id || null;
      fillProfileSelect($('pub-profile-tiktok'), profiles, pref, /hunterhearshort/i);
    } else {
      fillProfileSelect($('pub-profile-tiktok'), profiles, $('pub-profile-tiktok').value, /hunterhearshort/i);
    }

    if (!userPickedProfile.youtube) {
      const pref = runProfiles.youtube?.id || planProfiles.youtube?.id || null;
      fillProfileSelect($('pub-profile-youtube'), profiles, pref, /hoangson\.hut/i);
    } else {
      fillProfileSelect($('pub-profile-youtube'), profiles, $('pub-profile-youtube').value, /hoangson\.hut/i);
    }

    if (!userPickedProfile.facebook) {
      const pref = runProfiles.facebook?.id || planProfiles.facebook?.id || null;
      fillProfileSelect($('pub-profile-facebook'), profiles, pref, /hoangson\.hut/i);
    } else {
      fillProfileSelect($('pub-profile-facebook'), profiles, $('pub-profile-facebook').value, /hoangson\.hut/i);
    }
  }

  function renderBanner(run, busy) {
    const banner = $('pub-banner');
    const pill = $('pub-global-pill');
    const prog = $('pub-banner-progress');

    let bState = 'ready';
    let title = 'Sẵn sàng đăng tự động lên TikTok & YouTube Shorts';
    let msg = 'Một file JSON có thể đăng đồng thời lên TikTok (profile 1) và YouTube Shorts (profile 2) với giãn cách tự nhiên.';
    let pillText = 'Sẵn sàng';

    if (run) {
      pillText = RUN_STATUS_LABELS[run.status] || run.status;
      if (run.waitState && busy) {
        bState = 'waiting';
        const w = run.waitState;
        const pct = w.totalSec > 0 ? Math.min(100, Math.round(((w.totalSec - w.remainingSec) / w.totalSec) * 100)) : 0;
        title = `${w.reason} · còn ${formatDuration(w.remainingSec)}`;
        const otherRunning = run.items.filter(i => i.status === 'running').map(i => `${PLATFORM_SHORT[i.platform] || i.platform}: ${i.title}`);
        msg = otherRunning.length
          ? `Đang chạy song song: ${otherRunning.join(', ')} · Kế tiếp (${w.nextItemId}) lúc ${new Date(w.nextRunAt).toLocaleTimeString('vi-VN')}.`
          : `Tác vụ tiếp theo: ${w.nextItemId || ''} · dự kiến lúc ${new Date(w.nextRunAt).toLocaleTimeString('vi-VN')}.`;
        prog.hidden = false;
        prog.value = pct;
      } else {
        prog.hidden = true;
        if (run.status === 'running' || run.status === 'pausing') {
          bState = 'running';
          const currents = run.items.filter(i => i.status === 'running');
          title = run.status === 'pausing'
            ? 'Đang tạm dừng sau bước hiện tại…'
            : currents.length
              ? `Đang xử lý: ${currents.map(c => `[${PLATFORM_SHORT[c.platform] || c.platform}] ${c.title}`).join(' · ')}`
              : 'Đang kiểm tra phiên đăng nhập…';
          msg = currents.map(c => c.detail).filter(Boolean).join(' | ') || run.profileName || '';
        } else if (run.error || run.status === 'completed_with_errors') {
          bState = 'error';
          title = run.status === 'completed_with_errors' ? 'Hoàn tất danh sách (có tác vụ lỗi hoặc bỏ qua)' : 'Hàng đợi tạm dừng do cần xử lý';
          msg = run.error || 'Xem chi tiết lỗi ở bảng bên dưới rồi bấm Thử lại.';
        } else if (run.status === 'completed') {
          bState = 'completed';
          title = `Đã hoàn tất ${run.items.filter(i => i.status === 'completed').length}/${run.items.length} tác vụ đăng`;
          msg = `${run.profileName || ''} · hoàn tất lúc ${new Date(run.updatedAt).toLocaleTimeString('vi-VN')}.`;
        } else if (run.status === 'paused') {
          bState = 'ready';
          title = 'Hàng đợi đang tạm dừng';
          msg = `Đã xong ${run.items.filter(i => i.status === 'completed').length}/${run.items.length} tác vụ · bấm Tiếp tục để chạy tiếp.`;
        } else if (run.status === 'cancelled') {
          bState = 'ready';
          title = 'Hàng đợi đã kết thúc';
          msg = 'Bạn có thể nhập file JSON mới để bắt đầu lô đăng khác.';
        }
      }
    } else if (state?.pendingPlan) {
      prog.hidden = true;
      const p = state.pendingPlan;
      pillText = p.ok ? `${p.items.length} tác vụ sẵn sàng` : 'File JSON có lỗi';
      bState = p.ok ? 'ready' : 'error';
      title = p.ok
        ? `Đã kiểm tra ${p.videoCount || p.items.length} video → ${p.items.length} tác vụ (${(p.platforms || []).map(x => PLATFORM_SHORT[x] || x).join(' + ')})`
        : 'File JSON chưa hợp lệ — xem lỗi ở bên trái';
      msg = p.file || '';
    } else {
      prog.hidden = true;
    }

    banner.dataset.state = bState;
    $('pub-banner-title').textContent = title;
    $('pub-banner-msg').textContent = msg;
    pill.textContent = pillText;

    const hasWaiting = Boolean(busy && run?.waitState);
    const hasPending = Boolean(run && !busy && ['paused'].includes(run.status) && run.items.some(i => i.status === 'queued'));
    const hasRetryable = Boolean(run && !busy && run.items.some(i => ['failed', 'interrupted', 'skipped'].includes(i.status)));

    $('pub-skip-wait').hidden = !hasWaiting;
    $('pub-skip-wait').disabled = working;
    $('pub-banner-pause').hidden = !busy;
    $('pub-banner-pause').disabled = working || Boolean(run?.pauseRequested);
    $('pub-banner-resume').hidden = !hasPending;
    $('pub-banner-resume').disabled = working;
    $('pub-banner-retry-all').hidden = !hasRetryable;
    $('pub-banner-retry-all').disabled = working;
  }

  function render() {
    renderPlatforms();
    renderProfiles();

    const run = state?.run || null;
    const plan = state?.pendingPlan || null;
    const busy = Boolean(state?.busy);
    const allItems = plan ? plan.items : (run?.items || []);
    const tabItems = selectedTab === 'all' ? allItems : allItems.filter(i => i.platform === selectedTab);

    if (!pacingDirty) {
      if (plan?.pacing) writePacingToForm(plan.pacing);
      else if (run?.pacing) writePacingToForm(run.pacing);
      else if (state?.pacingPresets?.natural) writePacingToForm(state.pacingPresets.natural);
    }
    if (!scheduleDirty) {
      if (plan?.tiktokSchedule) writeScheduleToForm(plan.tiktokSchedule);
      else if (run?.tiktokSchedule) writeScheduleToForm(run.tiktokSchedule);
      else if (state?.defaultTiktokSchedule) writeScheduleToForm(state.defaultTiktokSchedule);
    }
    if (!ytScheduleDirty) {
      if (plan?.youtubeSchedule) writeYoutubeScheduleToForm(plan.youtubeSchedule);
      else if (run?.youtubeSchedule) writeYoutubeScheduleToForm(run.youtubeSchedule);
      else if (state?.defaultYoutubeSchedule) writeYoutubeScheduleToForm(state.defaultYoutubeSchedule);
    }
    if (!fbScheduleDirty) {
      if (plan?.facebookSchedule) writeFacebookScheduleToForm(plan.facebookSchedule);
      else if (run?.facebookSchedule) writeFacebookScheduleToForm(run.facebookSchedule);
      else if (state?.defaultFacebookSchedule) writeFacebookScheduleToForm(state.defaultFacebookSchedule);
    }
    $('pub-tt-sched-fields').hidden = !$('pub-tt-sched-enabled').checked;
    $('pub-yt-sched-fields').hidden = !$('pub-yt-sched-enabled').checked;
    $('pub-fb-sched-fields').hidden = !$('pub-fb-sched-enabled').checked;

    const schedCfg = readScheduleFromForm();
    const ytSchedCfg = readYoutubeScheduleFromForm();
    const fbSchedCfg = readFacebookScheduleFromForm();
    const tiktokItemsForPreview = (plan ? allItems : []).filter(i => i.platform === 'tiktok');
    const youtubeItemsForPreview = (plan ? allItems : []).filter(i => i.platform === 'youtube');
    const facebookItemsForPreview = (plan ? allItems : []).filter(i => i.platform === 'facebook');
    const schedPreview = previewScheduleSlots(tiktokItemsForPreview.length, schedCfg, { platform: 'tiktok' });
    const ytSchedPreview = previewScheduleSlots(youtubeItemsForPreview.length, ytSchedCfg, { platform: 'youtube' });
    const fbSchedPreview = previewScheduleSlots(facebookItemsForPreview.length, fbSchedCfg, { platform: 'facebook' });
    const previewMap = new Map();
    if (schedCfg.enabled && plan) {
      tiktokItemsForPreview.forEach((it, idx) => {
        if (schedPreview.slots[idx]) previewMap.set(it.id, schedPreview.slots[idx].display);
      });
    }
    if (ytSchedCfg.enabled && plan) {
      youtubeItemsForPreview.forEach((it, idx) => {
        if (ytSchedPreview.slots[idx]) previewMap.set(it.id, ytSchedPreview.slots[idx].display);
      });
    }
    if (fbSchedCfg.enabled && plan) {
      facebookItemsForPreview.forEach((it, idx) => {
        if (fbSchedPreview.slots[idx]) previewMap.set(it.id, fbSchedPreview.slots[idx].display);
      });
    }
    const schedSummary = $('pub-tt-sched-summary');
    if (schedCfg.enabled) {
      if (!schedPreview.ok) {
        schedSummary.textContent = '⚠ ' + schedPreview.error;
        schedSummary.className = 'pub-note is-error';
      } else if (tiktokItemsForPreview.length) {
        schedSummary.textContent = `✓ Tự động lên lịch ${tiktokItemsForPreview.length} video TikTok (tối đa ${schedCfg.maxPerDay}/ngày): đầu tiên ${schedPreview.slots[0]?.display} → cuối ${schedPreview.slots[schedPreview.slots.length - 1]?.display}.`;
        schedSummary.className = 'pub-note is-ok';
      } else {
        schedSummary.textContent = `Bật hẹn lịch TikTok Studio: tối đa ${schedCfg.maxPerDay} video/ngày vào khung giờ ${schedCfg.slots.join(', ')} (tự bỏ qua giờ đã qua hoặc sát < 20 phút).`;
        schedSummary.className = 'pub-note';
      }
    }
    const ytSummary = $('pub-yt-sched-summary');
    if (ytSchedCfg.enabled) {
      if (!ytSchedPreview.ok) {
        ytSummary.textContent = '⚠ ' + ytSchedPreview.error;
        ytSummary.className = 'pub-note is-error';
      } else if (youtubeItemsForPreview.length) {
        ytSummary.textContent = `✓ Tự động lên lịch ${youtubeItemsForPreview.length} video YouTube (tối đa ${ytSchedCfg.maxPerDay}/ngày): đầu tiên ${ytSchedPreview.slots[0]?.display} → cuối ${ytSchedPreview.slots[ytSchedPreview.slots.length - 1]?.display}.`;
        ytSummary.className = 'pub-note is-ok';
      } else {
        ytSummary.textContent = `Bật hẹn lịch YouTube Studio: tối đa ${ytSchedCfg.maxPerDay} video/ngày vào khung giờ ${ytSchedCfg.slots.join(', ')} (tự bỏ qua giờ đã qua hoặc sát < 20 phút).`;
        ytSummary.className = 'pub-note';
      }
    }
    const fbSummary = $('pub-fb-sched-summary');
    if (fbSchedCfg.enabled) {
      if (!fbSchedPreview.ok) {
        fbSummary.textContent = '⚠ ' + fbSchedPreview.error;
        fbSummary.className = 'pub-note is-error';
      } else if (facebookItemsForPreview.length) {
        fbSummary.textContent = `✓ Tự động lên lịch ${facebookItemsForPreview.length} video Facebook Reels (tối đa ${fbSchedCfg.maxPerDay}/ngày): đầu tiên ${fbSchedPreview.slots[0]?.display} → cuối ${fbSchedPreview.slots[fbSchedPreview.slots.length - 1]?.display}.`;
        fbSummary.className = 'pub-note is-ok';
      } else {
        fbSummary.textContent = `Bật hẹn lịch Facebook Reels: tối đa ${fbSchedCfg.maxPerDay} video/ngày vào khung giờ ${fbSchedCfg.slots.join(', ')} (tự bỏ qua giờ đã qua hoặc sát < 25 phút).`;
        fbSummary.className = 'pub-note';
      }
    }

    renderBanner(run, busy);

    // Validation box
    const valBox = $('pub-validation');
    if (plan) {
      valBox.hidden = false;
      valBox.replaceChildren();
      valBox.append(el('strong', plan.ok
        ? `✓ Hợp lệ: ${plan.videoCount || plan.items.length} video · ${plan.items.length} tác vụ (${(plan.platforms || []).map(x => PLATFORM_SHORT[x] || x).join(' + ')})`
        : `✕ Chưa thể chạy (${plan.errors.length} lỗi):`
      ));
      if (plan.file) valBox.append(el('p', plan.file));
      for (const err of plan.errors || []) valBox.append(el('p', '• ' + err, 'pub-err'));
      for (const warn of plan.warnings || []) valBox.append(el('p', '⚠ ' + warn, 'pub-warn'));
    } else {
      valBox.hidden = true;
    }

    const activeUnfinishedRun = Boolean(
      run &&
      !['completed', 'completed_with_errors', 'cancelled'].includes(run.status) &&
      run.items.some(i => ['queued', 'interrupted', 'running'].includes(i.status))
    );
    const startBtn = $('pub-start');
    startBtn.textContent = selectedTab === 'tiktok'
      ? '▶ Chỉ đăng TikTok'
      : selectedTab === 'youtube'
        ? '▶ Chỉ đăng YouTube Shorts'
        : selectedTab === 'facebook'
          ? '▶ Chỉ đăng Facebook Reels'
          : '▶ Bắt đầu đăng đa kênh';

    $('pub-import').disabled = working || busy;
    $('pub-sample').disabled = working;
    for (const id of ['pub-check-tiktok', 'pub-login-tiktok', 'pub-profile-tiktok', 'pub-check-youtube', 'pub-login-youtube', 'pub-profile-youtube', 'pub-check-facebook', 'pub-login-facebook', 'pub-profile-facebook', 'pub-tt-sched-enabled', 'pub-tt-sched-max', 'pub-tt-sched-slots', 'pub-tt-sched-start', 'pub-yt-sched-enabled', 'pub-yt-sched-max', 'pub-yt-sched-slots', 'pub-yt-sched-start', 'pub-fb-sched-enabled', 'pub-fb-sched-max', 'pub-fb-sched-slots', 'pub-fb-sched-start']) {
      $(id).disabled = working || busy;
    }
    $('pub-open-tiktok').disabled = working;
    $('pub-open-youtube').disabled = working;
    $('pub-open-facebook').disabled = working;
    const schedInvalid = (schedCfg.enabled && !schedPreview.ok && tabItems.some(i => i.platform === 'tiktok'))
      || (ytSchedCfg.enabled && !ytSchedPreview.ok && tabItems.some(i => i.platform === 'youtube'))
      || (fbSchedCfg.enabled && !fbSchedPreview.ok && tabItems.some(i => i.platform === 'facebook'));
    startBtn.disabled = working || busy || !plan?.ok || !tabItems.length || activeUnfinishedRun || schedInvalid;
    $('pub-resume').hidden = !run || busy || !run.items.some(i => i.status === 'queued') || ['completed', 'completed_with_errors', 'cancelled'].includes(run.status);
    $('pub-resume').disabled = working;
    $('pub-pause').hidden = !busy;
    $('pub-pause').disabled = working || Boolean(run?.pauseRequested);
    $('pub-cancel').hidden = !run || busy || ['completed', 'completed_with_errors', 'cancelled'].includes(run.status);
    $('pub-cancel').disabled = working;
    $('pub-clear').hidden = !run || busy || activeUnfinishedRun;
    $('pub-clear').disabled = working;

    // Metrics
    const doneCount = tabItems.filter(i => i.status === 'completed').length;
    const runningCount = tabItems.filter(i => i.status === 'running').length;
    const queuedCount = tabItems.filter(i => !i.status || i.status === 'queued').length;
    const issueCount = tabItems.filter(i => ['failed', 'interrupted', 'skipped'].includes(i.status)).length;
    $('pub-m-done').textContent = `${doneCount} / ${tabItems.length}`;
    $('pub-m-running').textContent = String(runningCount);
    $('pub-m-queued').textContent = String(queuedCount);
    $('pub-m-issues').textContent = String(issueCount);

    // Filtered rows
    const query = $('pub-search').value.trim().toLocaleLowerCase('vi');
    const filter = $('pub-filter').value;
    const filtered = tabItems.filter(item => {
      if (query) {
        const hay = `${item.id} ${item.platform} ${item.title} ${item.description} ${(item.hashtags || []).join(' ')} ${item.fileName}`.toLocaleLowerCase('vi');
        if (!hay.includes(query)) return false;
      }
      const st = item.status || 'queued';
      if (filter === 'queued') return st === 'queued';
      if (filter === 'running') return st === 'running';
      if (filter === 'completed') return st === 'completed';
      if (filter === 'issues') return ['failed', 'interrupted', 'skipped'].includes(st);
      return true;
    });

    const tbody = $('pub-rows');
    const wrap = tbody.closest('.pub-table-wrap');
    const scrollTop = wrap ? wrap.scrollTop : 0;
    tbody.replaceChildren();
    $('pub-empty').hidden = tabItems.length > 0;

    for (const item of filtered) {
      const tr = el('tr');
      if (item.id === selectedItemId) tr.className = 'is-active';
      const st = item.status || 'queued';

      const tdTitle = el('td', null, 'pub-cell-title');
      const heading = el('strong');
      const badge = el('span', PLATFORM_SHORT[item.platform] || item.platform, 'pub-channel-tag');
      badge.dataset.platform = item.platform;
      heading.append(badge, document.createTextNode(item.title));
      tdTitle.append(
        heading,
        el('small', `${item.id} · ${item.fileName}${item.sizeBytes ? ` (${formatBytes(item.sizeBytes)})` : ''}`)
      );

      const tdCap = el('td');
      tdCap.append(el('div', item.captionPreview || '(Không có mô tả)', 'pub-caption-snippet'));

      const overrideMode = $('pub-mode-override').value || run?.publishModeOverride || '';
      const previewSlot = previewMap.get(item.id);
      const isAutoSched = (item.platform === 'tiktok' && schedCfg.enabled && !run)
        || (item.platform === 'youtube' && ytSchedCfg.enabled && !run)
        || (item.platform === 'facebook' && fbSchedCfg.enabled && !run);
      const effectiveMode = ((previewSlot || isAutoSched) && overrideMode !== 'draft' && overrideMode !== 'dry_run')
        ? 'schedule'
        : (overrideMode || item.publishMode || 'post');
      const tdCfg = el('td');
      tdCfg.append(
        el('div', MODE_LABELS[effectiveMode] || effectiveMode),
        el('small', `${VIS_LABELS[item.visibility] || item.visibility}${item.aiGenerated ? ' · AI' : ''}`, 'pub-note')
      );
      const displaySched = previewSlot || item.scheduledDisplay || (item.scheduleAt ? new Date(item.scheduleAt).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' }) : null);
      if (displaySched) {
        tdCfg.append(el('div', `⏰ ${displaySched}`, 'pub-schedule-tag'));
      }

      const tdStatus = el('td');
      const pill = el('span', STATUS_LABELS[st] || st, 'pub-pill');
      pill.dataset.status = st;
      tdStatus.append(pill);
      if (item.detail || item.error) {
        tdStatus.append(el('div', item.error || item.detail, 'pub-note' + (item.error ? ' is-error' : '')));
      }

      const tdAct = el('td');
      const actWrap = el('div', null, 'pub-row-actions');
      const openBtn = el('button', 'Mở file', 'text-button');
      openBtn.onclick = e => {
        e.stopPropagation();
        void runAction(() => api(window.studio.publishOpenFile(item.videoPath)));
      };
      actWrap.append(openBtn);
      if (run && !plan) {
        if (['queued', 'interrupted'].includes(st)) {
          const skipBtn = el('button', 'Bỏ qua', 'text-button');
          skipBtn.disabled = working;
          skipBtn.onclick = e => {
            e.stopPropagation();
            void runAction(async () => { state = await api(window.studio.publishSkip(item.id)); });
          };
          actWrap.append(skipBtn);
        }
        if (['failed', 'interrupted', 'skipped'].includes(st)) {
          const retryBtn = el('button', 'Thử lại', 'text-button');
          retryBtn.disabled = working || busy;
          retryBtn.onclick = e => {
            e.stopPropagation();
            void runAction(async () => { state = await api(window.studio.publishRetry(item.id)); }, `Đang chạy lại ${item.id}…`);
          };
          actWrap.append(retryBtn);
        }
      }
      tdAct.append(actWrap);

      tr.append(tdTitle, tdCap, tdCfg, tdStatus, tdAct);
      tr.onclick = () => {
        selectedItemId = item.id;
        renderDetail(allItems, run);
        for (const row of tbody.children) row.classList.toggle('is-active', row === tr);
      };
      tbody.append(tr);
    }
    if (wrap) wrap.scrollTop = scrollTop;

    renderDetail(allItems, run);
  }

  function renderDetail(items, run) {
    const detail = $('pub-detail');
    const item = items.find(i => i.id === selectedItemId) || null;
    detail.replaceChildren();
    if (!item) {
      detail.textContent = 'Chọn một dòng trong bảng trên để xem đầy đủ tiêu đề, mô tả, thẻ từ khóa, profile và kết quả đăng.';
    } else {
      detail.append(
        el('strong', `[${PLATFORM_SHORT[item.platform] || item.platform}] ${item.id} · ${item.title}`),
        el('div', `Đường dẫn: ${item.videoPath}`),
        el('div', `Chế độ: ${MODE_LABELS[item.publishMode] || item.publishMode} · Quyền xem: ${VIS_LABELS[item.visibility] || item.visibility}${item.profileName ? ` · Profile: ${item.profileName}` : ''}`),
        el('div', `Nội dung mô tả: ${item.captionPreview || '(Trống)'}`)
      );
      if (item.platform === 'youtube' && item.youtube) {
        detail.append(el('div', `YouTube: ${item.youtube.madeForKids ? 'Dành cho trẻ em' : 'Không dành cho trẻ em'} · Nội dung AI: ${item.youtube.alteredContent ? 'Có' : 'Không'}${item.youtube.tags?.length ? ` · Tags: ${item.youtube.tags.join(', ')}` : ''}`));
      }
      if (item.platform === 'facebook' && item.facebook) {
        detail.append(el('div', `Facebook Fanpage: ${item.facebook.pageName || 'Xưởng Gấu Bông'} (asset_id: ${item.facebook.assetId || '392477331111007'}) · Nội dung AI: ${item.aiGenerated ? 'Có' : 'Không'}`));
      }
      if (item.scheduleAt) detail.append(el('div', `Hẹn giờ: ${new Date(item.scheduleAt).toLocaleString('vi-VN')}`));
      if (item.result) {
        detail.append(el('div', `Kết quả (${item.result.mode}): hoàn tất lúc ${new Date(item.result.publishedAt).toLocaleString('vi-VN')}${item.result.videoUrl ? ` · ${item.result.videoUrl}` : ''}`, 'pub-note is-ok'));
      }
      if (item.error) detail.append(el('div', `Lỗi: ${item.error}`, 'pub-note is-error'));
    }

    const events = (run?.events || []).filter(e => !selectedItemId || !e.itemId || e.itemId === selectedItemId).slice(-120);
    $('pub-events').textContent = events.length
      ? events.map(e => `${new Date(e.time).toLocaleTimeString('vi-VN')} [${e.level}] ${e.itemId ? e.itemId + ' ' : ''}${e.stage || ''}: ${e.message}`).join('\n')
      : 'Chưa có nhật ký đăng bài.';
  }

  async function refresh(force = false) {
    if (polling) return;
    polling = true;
    try {
      state = await api(window.studio.publishStatus());
      if (force || document.body.dataset.view === 'publish') render();
    } catch {} finally {
      polling = false;
    }
  }

  async function show() {
    document.body.dataset.view = 'publish';
    $('app-route').textContent = 'WORKSPACE / ĐĂNG ĐA KÊNH';
    for (const item of document.querySelectorAll('aside nav > div')) {
      item.classList.toggle('selected', item === nav);
    }
    await refresh(true);
  }

  nav.onclick = show;
  nav.onkeydown = e => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      show();
    }
  };

  $('pub-back-all').onclick = () => {
    selectedTab = 'all';
    render();
  };

  $('pub-profile-tiktok').onchange = () => { userPickedProfile.tiktok = true; };
  $('pub-profile-youtube').onchange = () => { userPickedProfile.youtube = true; };
  $('pub-profile-facebook').onchange = () => { userPickedProfile.facebook = true; };

  $('pub-pacing-preset').onchange = () => {
    pacingDirty = true;
    const key = $('pub-pacing-preset').value;
    if (key !== 'custom' && state?.pacingPresets?.[key]) {
      writePacingToForm(state.pacingPresets[key]);
    } else {
      updatePacingSummary();
    }
  };

  for (const id of [
    'pub-delay-min', 'pub-delay-max', 'pub-type-min', 'pub-type-max',
    'pub-act-min', 'pub-act-max', 'pub-rev-min', 'pub-rev-max',
    'pub-break-every', 'pub-break-min', 'pub-break-max',
    'pub-window-enabled', 'pub-window-start', 'pub-window-end'
  ]) {
    $(id).addEventListener('input', () => {
      pacingDirty = true;
      $('pub-pacing-preset').value = 'custom';
      updatePacingSummary();
    });
  }

  for (const id of ['pub-tt-sched-enabled', 'pub-tt-sched-max', 'pub-tt-sched-slots', 'pub-tt-sched-start']) {
    $(id).addEventListener('input', () => {
      scheduleDirty = true;
      render();
    });
    $(id).addEventListener('change', () => {
      scheduleDirty = true;
      render();
    });
  }
  for (const id of ['pub-yt-sched-enabled', 'pub-yt-sched-max', 'pub-yt-sched-slots', 'pub-yt-sched-start']) {
    $(id).addEventListener('input', () => {
      ytScheduleDirty = true;
      render();
    });
    $(id).addEventListener('change', () => {
      ytScheduleDirty = true;
      render();
    });
  }
  for (const id of ['pub-fb-sched-enabled', 'pub-fb-sched-max', 'pub-fb-sched-slots', 'pub-fb-sched-start']) {
    $(id).addEventListener('input', () => {
      fbScheduleDirty = true;
      render();
    });
    $(id).addEventListener('change', () => {
      fbScheduleDirty = true;
      render();
    });
  }

  $('pub-search').oninput = () => render();
  $('pub-filter').onchange = () => render();
  $('pub-mode-override').onchange = () => render();

  function wirePlatformButtons(platform, selectId, checkId, openId, loginId) {
    const name = PLATFORM_SHORT[platform] || platform;
    $(checkId).onclick = () => runAction(async () => {
      setSessionNote(`Đang mở ${name} Studio và kiểm tra phiên đăng nhập…`);
      const res = await api(window.studio.publishCheckSession({
        platform,
        profileId: $(selectId).value
      }));
      if (res.ok) {
        setSessionNote(`✓ [${name}] Đã đăng nhập trên profile ${res.profileName}${res.account ? ` (${res.account})` : ''}.`, 'ok');
      } else {
        setSessionNote(`⚠ [${name}] ${res.message}`, 'warn');
      }
    });

    $(openId).onclick = () => runAction(async () => {
      const res = await api(window.studio.publishOpenStudio({
        platform,
        profileId: $(selectId).value,
        loginMode: false
      }));
      setSessionNote(`Đã mở ${name} Studio trên trình duyệt tự động (${res.profileName}).`, 'ok');
    });

    $(loginId).onclick = () => runAction(async () => {
      const res = await api(window.studio.publishOpenStudio({
        platform,
        profileId: $(selectId).value,
        loginMode: true
      }));
      setSessionNote(`Đã mở trình duyệt sạch (${res.profileName}) cho ${name}. Đăng nhập xong hãy đóng cửa sổ đó rồi bấm "Kiểm tra".`, 'warn');
    });
  }

  wirePlatformButtons('tiktok', 'pub-profile-tiktok', 'pub-check-tiktok', 'pub-open-tiktok', 'pub-login-tiktok');
  wirePlatformButtons('youtube', 'pub-profile-youtube', 'pub-check-youtube', 'pub-open-youtube', 'pub-login-youtube');
  wirePlatformButtons('facebook', 'pub-profile-facebook', 'pub-check-facebook', 'pub-open-facebook', 'pub-login-facebook');

  $('pub-sample').onclick = () => runAction(async () => {
    const res = await api(window.studio.publishSample({
      platforms: targetPlatformsForTab(),
      profileMap: readProfileMap()
    }));
    if (!res.cancelled) setFeedback(`Đã lưu file JSON mẫu đa kênh tại: ${res.file}`, 'ok');
  });

  $('pub-import').onclick = () => runAction(async () => {
    const res = await api(window.studio.publishImport());
    if (res.cancelled) return;
    state = res.snapshot;
    selectedItemId = res.plan?.items?.[0]?.id || null;
    pacingDirty = false;
    scheduleDirty = false;
    ytScheduleDirty = false;
    fbScheduleDirty = false;
    userPickedProfile.tiktok = false;
    userPickedProfile.youtube = false;
    userPickedProfile.facebook = false;
    const plats = res.plan?.platforms || [];
    if (plats.length > 1) selectedTab = 'all';
    else if (plats.length === 1 && ['tiktok', 'youtube', 'facebook'].includes(plats[0])) selectedTab = plats[0];
    setFeedback(
      res.plan.ok
        ? `Đã nạp ${res.plan.videoCount || res.plan.items.length} video (${res.plan.items.length} tác vụ) từ ${res.file}`
        : `File có ${res.plan.errors.length} lỗi cần sửa trước khi chạy.`,
      res.plan.ok ? 'ok' : 'error'
    );
  });

  $('pub-start').onclick = () => runAction(async () => {
    state = await api(window.studio.publishStart({
      profileMap: readProfileMap(),
      targetPlatforms: targetPlatformsForTab(),
      pacing: readPacingFromForm(),
      tiktokSchedule: readScheduleFromForm(),
      youtubeSchedule: readYoutubeScheduleFromForm(),
      facebookSchedule: readFacebookScheduleFromForm(),
      publishModeOverride: $('pub-mode-override').value || null,
      discardOnDryRun: true
    }));
  }, 'Đã bắt đầu hàng đợi đăng đa kênh với kịch bản giãn cách tự nhiên.');

  const doResume = () => runAction(async () => {
    state = await api(window.studio.publishResume({
      profileMap: readProfileMap(),
      pacing: readPacingFromForm(),
      publishModeOverride: $('pub-mode-override').value || null
    }));
  }, 'Đã tiếp tục hàng đợi đăng.');

  const doPause = () => runAction(async () => {
    state = await api(window.studio.publishPause());
  }, 'Đã gửi yêu cầu tạm dừng.');

  $('pub-resume').onclick = doResume;
  $('pub-banner-resume').onclick = doResume;
  $('pub-pause').onclick = doPause;
  $('pub-banner-pause').onclick = doPause;

  $('pub-skip-wait').onclick = () => runAction(async () => {
    state = await api(window.studio.publishSkipWait(selectedTab === 'all' ? null : selectedTab));
  }, 'Đang bỏ qua thời gian chờ giãn cách để chạy video tiếp theo ngay.');

  $('pub-banner-retry-all').onclick = () => runAction(async () => {
    state = await api(window.studio.publishRetry(null));
  }, 'Đang thử lại các tác vụ lỗi / gián đoạn.');

  $('pub-cancel').onclick = () => runAction(async () => {
    state = await api(window.studio.publishCancel());
  }, 'Đã kết thúc hàng đợi.');

  $('pub-clear').onclick = () => runAction(async () => {
    state = await api(window.studio.publishClear());
    selectedItemId = null;
    pacingDirty = false;
    scheduleDirty = false;
    ytScheduleDirty = false;
    fbScheduleDirty = false;
  }, 'Đã xóa danh sách cũ.');

  $('pub-export-logs').onclick = () => runAction(async () => {
    const res = await api(window.studio.publishLogsExport());
    if (!res.cancelled) setFeedback(`Đã xuất nhật ký: ${res.file}`, 'ok');
  });

  setInterval(() => {
    if (!working && (document.body.dataset.view === 'publish' || state?.busy)) {
      void refresh(false);
    }
  }, 1000);

  void refresh(true);
})();

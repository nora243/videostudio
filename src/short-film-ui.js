(() => {
  const $ = id => document.getElementById(id);
  const el = (tag, text, cls) => {
    const n = document.createElement(tag);
    if (text !== undefined && text !== null) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  };
  const STAGE_LABELS = {
    script: '1. Kịch bản tập',
    videos: '2. Tạo cảnh 720p',
    upscale: '3. Tải 1080p',
    cleanup: '4. Xóa watermark',
    merge: '5. Ghép tập'
  };
  const STATE_TEXT = {
    draft: 'Bản nháp',
    pending: 'Chờ chạy',
    ready: 'Sẵn sàng',
    running: 'Đang chạy',
    paused: 'Tạm dừng',
    error: 'Có lỗi',
    completed: 'Hoàn tất'
  };

  const nav = el('div', '▤   Phim ngắn 9:16');
  nav.id = 'shortfilm-nav';
  nav.role = 'button';
  nav.tabIndex = 0;
  const scriptNav = $('script-nav');
  if (scriptNav) scriptNav.after(nav);
  else document.querySelector('aside nav').append(nav);

  const section = el('section');
  section.id = 'shortfilm-section';
  section.innerHTML = `
    <div class="sf-head">
      <div>
        <div class="eyebrow">PHIM NGẮN DỌC · 9:16 · 1080P TỰ ĐỘNG</div>
        <h1>Sản xuất Phim ngắn 9:16</h1>
      </div>
      <div class="sf-head-controls">
        <select id="sf-film-select" aria-label="Chọn dự án phim ngắn"></select>
        <button id="sf-new-film" class="secondary">+ Phim mới</button>
        <button id="sf-open-outputs" class="secondary">Thư mục tập phim</button>
        <span id="sf-global-pill" class="status-pill">Sẵn sàng</span>
      </div>
    </div>

    <div id="sf-banner" class="sf-banner" data-state="ready">
      <div class="sf-banner-text">
        <strong id="sf-banner-title">Sẵn sàng sản xuất phim ngắn 9:16</strong>
        <span id="sf-banner-msg">Bấm "AI tổng hợp chủ đề hot & Lên kịch bản phim" để bắt đầu.</span>
      </div>
      <div class="sf-banner-actions">
        <button id="sf-switch-flow-btn" hidden>⇄ Chuyển sang project Flow mới</button>
        <button id="sf-recreate-scene-btn" hidden>↻ Tạo lại cảnh lỗi</button>
        <button id="sf-retry-btn" class="secondary" hidden>↻ Thử lại bước lỗi</button>
        <button id="sf-pause-btn" class="secondary" hidden>Tạm dừng</button>
      </div>
    </div>

    <div class="sf-tabs" role="tablist" aria-label="Các bước sản xuất phim ngắn">
      <button class="sf-tab active" data-sf-tab="bible" role="tab">1. Chủ đề & Kịch bản phim <span id="sf-badge-bible" class="sf-tab-badge">Chưa có</span></button>
      <button class="sf-tab" data-sf-tab="assets" role="tab">2. Nhân vật & Bối cảnh <span id="sf-badge-assets" class="sf-tab-badge">0/0</span></button>
      <button class="sf-tab" data-sf-tab="episodes" role="tab">3. Tập phim & Sản xuất 1080p <span id="sf-badge-episodes" class="sf-tab-badge">0/0</span></button>
      <button class="sf-tab" data-sf-tab="logs" role="tab">4. Nhật ký & Lỗi <span id="sf-badge-logs" class="sf-tab-badge">0</span></button>
    </div>

    <div class="sf-body">
      <div id="sf-pane-bible" class="sf-pane">
        <div class="sf-bible-grid">
          <div class="sf-card">
            <h2>Lên ý tưởng & Kịch bản tổng thể</h2>
            <div class="sf-form">
              <label>Gợi ý chủ đề / ngách (để trống = AI tự tổng hợp chủ đề đang hot)
                <textarea id="sf-topic-hint" placeholder="Ví dụ: Drama công sở twist bất ngờ, hoặc để trống để AI tự chọn chủ đề đang hot nhất…"></textarea>
              </label>
              <label>Phong cách hình ảnh
                <select id="sf-style">
                  <option value="Điện ảnh hiện đại, ánh sáng tự nhiên, quay dọc 9:16 sắc nét">Điện ảnh hiện đại 9:16</option>
                  <option value="Dân dã, đời thường — tự quay bằng điện thoại, chân thực">Đời thường chân thực</option>
                  <option value="Phim tâm lý kịch tính, ánh sáng tương phản điện ảnh">Tâm lý kịch tính</option>
                  <option value="Hài tình huống gần gũi, màu sắc tươi sáng">Hài tình huống</option>
                  <option value="Hoạt hình 3D điện ảnh sắc nét">Hoạt hình 3D điện ảnh</option>
                  <option value="Gấu bông thật không lời thoại — ảnh thật chất liệu vải bông mềm mịn, kể chuyện bằng hành động">Gấu bông thật không thoại (Xưởng gấu bông)</option>
                  <option value="Hoài niệm thời kháng chiến (chống Pháp / chống Mỹ) — phim chân thực màu phim xưa ấm áp, góc máy tĩnh đơn giản, giàu biểu cảm và lời thoại sâu sắc">Hoài niệm kháng chiến chống Pháp / chống Mỹ (thế hệ xưa)</option>
                </select>
              </label>
              <div class="sf-form-row">
                <label>Số tập phim (tối đa 50)
                  <select id="sf-ep-count">
                    <option value="auto" selected>AI tự chia (3–5 tập)</option>
                  </select>
                </label>
                <label>Thời lượng / tập (&gt; 1 phút)
                  <select id="sf-ep-duration">
                    <option value="auto" selected>AI tự quyết định (&gt; 1 phút)</option>
                    <option value="72">Gợi ý ~72 giây</option>
                    <option value="96">Gợi ý ~96 giây</option>
                    <option value="120">Gợi ý ~120 giây (2 phút)</option>
                    <option value="150">Gợi ý ~150 giây (2,5 phút)</option>
                    <option value="180">Gợi ý ~180 giây (3 phút)</option>
                  </select>
                </label>
              </div>
              <label>Mô hình tạo video Flow (mặc định 720p → tải 1080p)
                <select id="sf-model">
                  <option value="Omni 1.2 Flash" selected>Omni 1.2 Flash</option>
                  <option value="Omni 1.1 Flash">Omni 1.1 Flash</option>
                </select>
              </label>
              <button id="sf-generate-bible-btn">✦ AI tổng hợp chủ đề hot &amp; Lên kịch bản phim</button>
              <button id="sf-toggle-import-bible-btn" class="secondary">Nhập JSON kịch bản thủ công</button>
            </div>
          </div>

          <div id="sf-bible-output" class="sf-card">
            <div class="sf-empty">Chưa có kịch bản tổng thể. Bấm <strong>AI tổng hợp chủ đề hot &amp; Lên kịch bản phim</strong> để Gemini đề xuất chủ đề, viết trọn cốt truyện và chia tập (&gt; 1 phút/tập).</div>
          </div>
        </div>
      </div>

      <div id="sf-pane-assets" class="sf-pane" hidden>
        <div class="sf-toolbar">
          <div class="sf-toolbar-note">Ảnh được tạo trực tiếp trên trình duyệt <strong>Gemini</strong> và tự động <strong>xóa watermark</strong>. Ảnh nhân vật chỉ chụp khuôn mặt từ cổ trở lên (không kèm trang phục) để giữ nhất quán mặt mà không làm sai đồ theo từng cảnh.</div>
          <div class="project-actions">
            <button id="sf-generate-all-assets">✦ Tạo toàn bộ ảnh còn thiếu (Gemini)</button>
          </div>
        </div>
        <div id="sf-assets-content"></div>
      </div>

      <div id="sf-pane-episodes" class="sf-pane" hidden>
        <div class="sf-toolbar">
          <div class="sf-toolbar-note">Mỗi tập dài &gt; 1 phút · Tạo video 720p (9:16) kèm ảnh nhân vật &amp; bối cảnh → Tải 1080p → Xóa watermark → Ghép tập hoàn chỉnh.</div>
          <div class="project-actions">
            <button id="sf-generate-all-scripts" class="secondary">1. Tạo kịch bản chi tiết tất cả tập</button>
            <button id="sf-produce-all-episodes">2. Sản xuất tự động tất cả tập (1080p)</button>
          </div>
        </div>
        <div id="sf-episodes-content"></div>
      </div>

      <div id="sf-pane-logs" class="sf-pane" hidden>
        <div class="sf-toolbar">
          <div class="sf-toolbar-note">Theo dõi tiến trình chi tiết và bắt lỗi từng thao tác của dự án phim ngắn hiện tại.</div>
          <select id="sf-log-filter" style="width:160px;margin:0;font-size:11px;padding:6px 8px;">
            <option value="all">Tất cả nhật ký</option>
            <option value="error">Chỉ hiện lỗi</option>
          </select>
        </div>
        <div id="sf-logs-content" class="sf-logs-list"></div>
      </div>
    </div>
  `;
  document.querySelector('main').append(section);

  const epCountSelect = $('sf-ep-count');
  for (let i = 1; i <= 50; i++) {
    const opt = el('option', `${i} tập`);
    opt.value = String(i);
    epCountSelect.append(opt);
  }

  let state = null;
  let activeTab = 'bible';
  let selectedEpisodeId = null;
  let selectedMergeFilmId = null;
  let selectedMergeIds = new Set();
  let mergeCustomTitle = '';
  let bibleImportFilmId = null;
  let bibleImportOpen = false;
  let bibleImportDraft = '';
  let importPanelEpisodeId = null;
  let importDraftText = '';
  let resetDownloadedByEp = new Map();
  let polling = false;
  let working = false;
  let lastRenderSig = '';

  async function api(promise) {
    const r = await promise;
    if (!r.ok) throw new Error(r.error || 'Thao tác thất bại.');
    return r.data;
  }

  function notify(msg) {
    if (window.workspaceUI?.notify) window.workspaceUI.notify(msg);
  }

  function switchTab(tab) {
    activeTab = tab;
    for (const btn of section.querySelectorAll('.sf-tab')) {
      btn.classList.toggle('active', btn.dataset.sfTab === tab);
    }
    for (const pane of section.querySelectorAll('.sf-pane')) {
      pane.hidden = pane.id !== `sf-pane-${tab}`;
    }
    render(true);
  }

  for (const btn of section.querySelectorAll('.sf-tab')) {
    btn.onclick = () => switchTab(btn.dataset.sfTab);
  }

  async function runAction(fn, successMsg) {
    if (working) return;
    working = true;
    try {
      state = await api(fn());
      if (successMsg) notify(successMsg);
      render(true);
    } catch (error) {
      notify(error.message);
    } finally {
      working = false;
      await refresh(true);
    }
  }

  function readFormConfig() {
    return {
      topicHint: $('sf-topic-hint').value.trim(),
      style: $('sf-style').value,
      episodeCount: $('sf-ep-count').value,
      targetDurationSeconds: $('sf-ep-duration').value === 'auto' ? 'auto' : (Number($('sf-ep-duration').value) || 'auto'),
      model: $('sf-model').value
    };
  }

  function syncFormFromFilm(film) {
    if (!film?.config) return;
    if (document.activeElement !== $('sf-topic-hint')) {
      $('sf-topic-hint').value = film.config.topicHint || '';
    }
    if (film.config.style && [...$('sf-style').options].some(o => o.value === film.config.style)) {
      $('sf-style').value = film.config.style;
    }
    $('sf-ep-count').value = String(film.config.episodeCount || 'auto');
    const dur = String(film.config.targetDurationSeconds || 'auto');
    if ([...$('sf-ep-duration').options].some(o => o.value === dur)) $('sf-ep-duration').value = dur;
    else $('sf-ep-duration').value = 'auto';
    if (film.config.model) $('sf-model').value = film.config.model;
  }

  function findActionableSceneError(film) {
    for (const ep of film?.episodes || []) {
      if (ep.status !== 'error') continue;
      const sceneProgress = (ep.scenesProgress || []).find(p => ['needs_review', 'failed', 'download_failed'].includes(p.status));
      if (sceneProgress) return { episode: ep, sceneProgress };
    }
    return null;
  }

  function formatProfileLabel(info) {
    if (!info) return 'Profile hiện tại';
    const name = info.name || info.profileName || info.id || 'Profile';
    const email = info.email || info.profileEmail || '';
    if (email && email !== name) return `${name} (${email})`;
    return name;
  }

  function findMismatchedEpisodes(film) {
    return (film?.episodes || []).filter(ep => ep.flowProfileMismatch);
  }

  const PLUSH_SILENT_STYLE = 'Gấu bông thật không lời thoại — ảnh thật chất liệu vải bông mềm mịn, kể chuyện bằng hành động';
  const WARTIME_NOSTALGIA_STYLE = 'Hoài niệm thời kháng chiến (chống Pháp / chống Mỹ) — phim chân thực màu phim xưa ấm áp, góc máy tĩnh đơn giản, giàu biểu cảm và lời thoại sâu sắc';
  const isPlushSilent = film => {
    const raw = String(film?.config?.style || film?.style || '').trim();
    return raw === PLUSH_SILENT_STYLE || /gấu bông.*(?:thật|không.*thoại)|plush.*silent/i.test(raw);
  };
  const isWartimeNostalgia = film => {
    const raw = String(film?.config?.style || film?.style || '').trim();
    return raw === WARTIME_NOSTALGIA_STYLE || /kháng chiến|chống pháp|chống m[ĩỹ]|hoài niệm.*chiến tranh|wartime.*nostalgia/i.test(raw);
  };

  function buildSampleEpisodeJson(film, ep) {
    if (ep.storyboard?.scenes?.length) {
      return JSON.stringify({
        title: ep.storyboard.title || ep.title,
        summary: ep.storyboard.summary || ep.summaryVi,
        scenes: ep.storyboard.scenes.map(sc => ({
          id: sc.id,
          beat: sc.beat || 'escalation',
          duration_seconds: sc.duration_seconds,
          ...(sc.shotType ? { shotType: sc.shotType } : {}),
          ...(sc.cameraMove ? { cameraMove: sc.cameraMove } : {}),
          characterIds: sc.characterIds || [],
          settingId: sc.settingId || film.settings?.[0]?.id || '',
          outfitHairNote: sc.outfitHairNote || '',
          description_vi: sc.description_vi || '',
          voiceover_vi: sc.voiceover_vi || '',
          video_prompt_en: sc.video_prompt_en || '',
          negative_prompt_en: sc.negative_prompt_en || 'identity swap, face distortion, extra limbs, text, subtitles, logos, watermarks',
          audio: {
            mode: sc.audio?.mode || 'native',
            narrator: sc.audio?.narrator || '',
            dialogue: (sc.audio?.dialogue || []).map(d => ({
              speaker: d.speaker,
              ...(d.delivery ? { delivery: d.delivery } : {}),
              text: d.text
            })),
            ambience: sc.audio?.ambience || '',
            music: sc.audio?.music || ''
          }
        }))
      }, null, 2);
    }
    const charId = film.characters?.[0]?.id || 'char_1';
    const setId = film.settings?.[0]?.id || 'setting_1';
    if (isPlushSilent(film)) {
      const sampleScenes = Array.from({ length: 12 }, (_, i) => ({
        id: i + 1,
        beat: i === 0 ? 'hook' : i < 6 ? 'escalation' : i < 9 ? 'turn' : i < 11 ? 'climax' : 'cliffhanger',
        duration_seconds: 12,
        shotType: '50mm Eye-Level Medium Shot',
        cameraMove: 'Gentle handheld glide at plush toy eye level',
        characterIds: [charId],
        settingId: setId,
        outfitHairNote: ep.outfitNotesVi || 'Giữ nguyên chất liệu vải bông thật và phụ kiện của gấu bông.',
        description_vi: `Diễn biến hành động không lời thoại cảnh ${i + 1} của ${ep.title}`,
        voiceover_vi: '',
        video_prompt_en: '9:16 vertical live-action real-world cinema shot at plush toy eye level inside the cozy workshop, natural warm lighting, real physical handmade stuffed teddy bear with visible fabric fur fibers and stitched seams acting silently through clear physical gestures. Tactile weight and soft cotton compression, no CGI, no cartoon.',
        negative_prompt_en: 'cartoon, 3D animation, Pixar, CGI, plastic toy, human face, talking mouth, lip movement, extra limbs, morphing, identity swap, text, subtitles, logos, watermarks',
        audio: {
          mode: 'native',
          narrator: '',
          dialogue: [],
          ambience: 'Soft plush fabric rustling, subtle wooden workbench Foley.',
          music: 'Warm gentle acoustic guitar and piano melody, strictly instrumental, no vocals.'
        }
      }));
      return JSON.stringify({
        title: ep.title,
        summary: ep.summaryVi,
        scenes: sampleScenes
      }, null, 2);
    }
    if (isWartimeNostalgia(film)) {
      const sampleScenes = Array.from({ length: 12 }, (_, i) => ({
        id: i + 1,
        beat: i === 0 ? 'hook' : i < 6 ? 'escalation' : i < 9 ? 'turn' : i < 11 ? 'climax' : 'cliffhanger',
        duration_seconds: 12,
        shotType: '50mm Static Medium Close-Up',
        cameraMove: 'Locked-off static tripod shot, zero camera movement',
        characterIds: [charId],
        settingId: setId,
        outfitHairNote: ep.outfitNotesVi || 'Trang phục và kiểu tóc mộc mạc chuẩn thời kháng chiến 1945–1975.',
        description_vi: `Cảnh ${i + 1}: Góc máy tĩnh tập trung biểu cảm và lời thoại sâu lắng thời kháng chiến cho ${ep.title}`,
        voiceover_vi: '',
        video_prompt_en: '9:16 vertical authentic 1960s Vietnam wartime drama, locked-off static tripod 50mm medium close-up, warm nostalgic 35mm film grain. Simple calm staging with minimal hand motion so facial expression and Vietnamese speech remain clear and natural, period-accurate attire and setting with zero modern objects.',
        negative_prompt_en: 'modern clothing, smartphone, plastic chair, LED lights, modern building, fast camera movement, shaky cam, graphic violence, blood, identity swap, face distortion, extra limbs, text, subtitles, logos, watermarks',
        audio: {
          mode: 'native',
          narrator: '',
          dialogue: [
            { speaker: charId, delivery: 'warm, slow, deeply emotional nostalgic tone', text: `Lời thoại chậm rãi, sâu lắng cảnh ${i + 1} của nhân vật.` }
          ],
          ambience: 'Quiet Vietnamese countryside dusk, gentle bamboo breeze.',
          music: 'Gentle nostalgic solo acoustic guitar and soft bamboo flute underscore, quiet behind dialogue.'
        }
      }));
      return JSON.stringify({
        title: ep.title,
        summary: ep.summaryVi,
        scenes: sampleScenes
      }, null, 2);
    }
    const sampleScenes = Array.from({ length: 6 }, (_, i) => ({
      id: i + 1,
      beat: i === 0 ? 'hook' : i < 3 ? 'escalation' : i === 3 ? 'turn' : i === 4 ? 'climax' : 'cliffhanger',
      duration_seconds: 12,
      shotType: '50mm Medium Close-Up',
      cameraMove: 'Subtle handheld drift',
      characterIds: [charId],
      settingId: setId,
      outfitHairNote: ep.outfitNotesVi || '',
      description_vi: `Diễn biến cảnh ${i + 1} của ${ep.title}`,
      voiceover_vi: '',
      video_prompt_en: '9:16 vertical cinematic 50mm medium close-up inside the scene setting, natural lighting, expressive acting matching dialogue. 35mm film grain.',
      negative_prompt_en: 'identity swap, face distortion, extra limbs, text, subtitles, logos, watermarks',
      audio: {
        mode: 'native',
        narrator: '',
        dialogue: [
          { speaker: charId, delivery: 'natural expressive tone', text: `Câu thoại cảnh ${i + 1} của nhân vật.` }
        ],
        ambience: 'Subtle natural room tone.',
        music: 'Minimal cinematic underscore.'
      }
    }));
    return JSON.stringify({
      title: ep.title,
      summary: ep.summaryVi,
      scenes: sampleScenes
    }, null, 2);
  }

  function buildSampleBibleJson(film, formConfig) {
    if (film?.episodes?.length && film?.characters?.length && film?.settings?.length) {
      return JSON.stringify({
        trendAnalysis: film.trendAnalysis || '',
        title: film.title || '',
        genre: film.genre || '',
        style: film.style || formConfig?.style || '',
        logline: film.logline || '',
        fullStoryArc: film.fullStoryArc || '',
        characters: film.characters.map(c => ({
          id: c.id,
          name: c.name,
          role: c.role,
          gender: c.gender,
          region: c.region,
          voiceDescription: c.voiceDescription,
          flowVoice: c.flowVoice,
          faceIdentityEn: c.faceIdentityEn,
          defaultOutfitEn: c.defaultOutfitEn,
          imagePromptEn: c.imagePromptEn
        })),
        settings: film.settings.map(s => ({
          id: s.id,
          name: s.name,
          descriptionVi: s.descriptionVi,
          settingDescriptionEn: s.settingDescriptionEn,
          lightingMoodEn: s.lightingMoodEn,
          imagePromptEn: s.imagePromptEn
        })),
        episodes: film.episodes.map(ep => ({
          episodeNumber: ep.episodeNumber,
          title: ep.title,
          summaryVi: ep.summaryVi,
          cliffhangerVi: ep.cliffhangerVi || '',
          ...(ep.targetDurationSeconds ? { targetDurationSeconds: ep.targetDurationSeconds } : {}),
          ...(ep.estimatedScenes ? { estimatedScenes: ep.estimatedScenes } : {}),
          characterIds: ep.characterIds || [],
          settingIds: ep.settingIds || [],
          outfitNotesVi: ep.outfitNotesVi || ''
        }))
      }, null, 2);
    }
    const style = formConfig?.style || 'Điện ảnh hiện đại, ánh sáng tự nhiên, quay dọc 9:16 sắc nét';
    const plushSilent = isPlushSilent({ config: { style } });
    const wartimeNostalgia = !plushSilent && isWartimeNostalgia({ config: { style } });
    const targetSec = formConfig?.targetDurationSeconds && formConfig.targetDurationSeconds !== 'auto'
      ? Number(formConfig.targetDurationSeconds)
      : (plushSilent || wartimeNostalgia ? 150 : 90);
    if (plushSilent) {
      return JSON.stringify({
        trendAnalysis: 'Phim ngắn gấu bông thật không lời thoại giúp người xem kết nối cảm xúc và yêu thích sản phẩm của Xưởng gấu bông.',
        title: 'Chuyện Nhỏ Ở Xưởng Gấu Bông',
        genre: 'Phim ngắn gấu bông thật · Kể chuyện không thoại',
        style,
        logline: 'Hai chú gấu bông mới hoàn thiện giúp nhau tìm lại chiếc nơ bị thất lạc trước giờ đóng hộp.',
        fullStoryArc: 'Mở đầu trên bàn thợ xưởng may, gặp sự cố rơi ruy băng, hai chú gấu cùng phối hợp tìm lại và kết thúc ấm áp.',
        characters: [
          {
            id: 'gau_nau',
            name: 'Gấu Nâu Mập',
            role: 'Nhân vật chính',
            gender: 'other',
            region: 'south',
            voiceDescription: 'Không lời thoại — diễn tả hoàn toàn qua hành động và biểu cảm gấu bông thật.',
            flowVoice: 'Orus',
            faceIdentityEn: '45cm real physical handmade brown sherpa plush teddy bear, cream stitched muzzle, glossy dark button eyes, hand-stitched thread nose, visible stitching seams, small checkered cotton ribbon bow',
            defaultOutfitEn: 'small checkered cotton ribbon bow',
            imagePromptEn: 'Photorealistic 1:1 full-body studio photograph of ONE real physical handmade 45cm brown sherpa plush teddy bear standing upright, visible fabric fur and stitching seams, clean neutral background, NOT 3D animation, NOT CGI, NOT cartoon, no text, no watermark'
          }
        ],
        settings: [
          {
            id: 'xuong_gau_bong',
            name: 'Bàn thợ Xưởng gấu bông',
            descriptionVi: 'Bàn gỗ ấm áp với giỏ bông gòn trắng, cuộn vải và cuộn ruy băng',
            settingDescriptionEn: 'Cozy real-world handmade plush workshop wooden table, woven basket of fluffy white cotton stuffing, ribbon spools, fabric rolls, warm golden sunlight',
            lightingMoodEn: 'Warm natural afternoon sunlight',
            imagePromptEn: 'Photorealistic 9:16 vertical real-world photograph of an empty cozy handmade plush workshop table, cotton basket, ribbon spools, warm afternoon sunlight, no characters, no people, no text, no watermark'
          }
        ],
        episodes: [
          {
            episodeNumber: 1,
            title: 'Tập 1: Chiếc nơ bị thất lạc',
            summaryVi: 'Gấu Nâu phát hiện chiếc nơ của bạn bị rơi dưới giỏ bông gòn và vụng về trèo lên lấy lại.',
            cliffhangerVi: 'Ngay khi đeo lại chiếc nơ, một chiếc hộp quà bất ngờ mở nắp phía sau bàn.',
            targetDurationSeconds: targetSec,
            estimatedScenes: Math.max(12, Math.ceil(targetSec / 10)),
            characterIds: ['gau_nau'],
            settingIds: ['xuong_gau_bong'],
            outfitNotesVi: 'Giữ nguyên chất liệu vải bông thật và nơ vải cổ.'
          }
        ]
      }, null, 2);
    }
    if (wartimeNostalgia) {
      return JSON.stringify({
        trendAnalysis: 'Câu chuyện hoài niệm thời kháng chiến với góc máy tĩnh đơn giản, lời thoại mộc mạc sâu sắc dễ chạm cảm xúc thế hệ cũ.',
        title: 'Bức Thư Dưới Ánh Đèn Dầu',
        genre: 'Phim ngắn hoài niệm thời kháng chiến',
        style,
        logline: 'Giữa những năm tháng kháng chiến, lá thư tay dưới ánh đèn dầu giữ trọn tình mẹ con và niềm tin ngày sum họp.',
        fullStoryArc: 'Mở đầu ở hiên nhà tranh hậu phương, người mẹ dặn dò con trước ngày lên đường; qua những tháng ngày chờ tin, câu chuyện khép lại bằng ký ức ấm áp tình người.',
        characters: [
          {
            id: 'me_hoa',
            name: 'Mẹ Hoa',
            role: 'Người mẹ hậu phương',
            gender: 'female',
            region: 'north',
            voiceDescription: 'Giọng nữ trung niên miền Bắc, ấm áp, chậm rãi, dễ nghe',
            flowVoice: 'Aoede',
            faceIdentityEn: '52-year-old 1960s rural Vietnamese mother, natural weathered warm skin, gentle dark eyes, zero modern makeup',
            defaultOutfitEn: 'worn dark brown Vietnamese ba ba cotton shirt',
            imagePromptEn: 'Photorealistic 1:1 medium three-quarter character portrait from head to waist of a 52-year-old 1960s rural Vietnamese mother, natural weathered skin, low tied hair, zero modern makeup, wearing a worn dark brown Vietnamese ba ba cotton shirt, warm vintage 35mm daylight, neutral background, no text, no watermark'
          }
        ],
        settings: [
          {
            id: 'hien_nha_tranh',
            name: 'Hiên nhà tranh ánh đèn dầu',
            descriptionVi: 'Hiên nhà tranh vách đất thời kháng chiến với chõng tre và ngọn đèn dầu',
            settingDescriptionEn: 'Authentic 1960s rural Vietnamese thatched-roof clay house veranda with bamboo bed, wooden table, ceramic teapot and kerosene oil lamp, zero modern objects',
            lightingMoodEn: 'Warm nostalgic golden kerosene lamp glow at dusk',
            imagePromptEn: 'Photorealistic 9:16 vertical cinematic establishing shot of an empty 1960s rural Vietnamese thatched-roof house veranda with kerosene oil lamp, warm vintage 35mm tones, zero modern objects, no people, no text, no watermark'
          }
        ],
        episodes: [
          {
            episodeNumber: 1,
            title: 'Tập 1: Đêm trước ngày lên đường',
            summaryVi: 'Dưới ánh đèn dầu, mẹ Hoa khâu lại chiếc áo cũ và dặn dò con trai trước sáng mai hành quân.',
            cliffhangerVi: 'Người con cất chiếc khăn rằn vào đáy ba lô trước lúc bình minh.',
            targetDurationSeconds: targetSec,
            estimatedScenes: Math.max(10, Math.ceil(targetSec / 12)),
            characterIds: ['me_hoa'],
            settingIds: ['hien_nha_tranh'],
            outfitNotesVi: 'Áo bà ba nâu sờn vai, tóc búi thấp giản dị chuẩn thời kỳ.'
          }
        ]
      }, null, 2);
    }
    return JSON.stringify({
      trendAnalysis: 'Phân tích ngắn lý do chủ đề này thu hút người xem 9:16.',
      title: 'Tên Series Phim Ngắn Mới',
      genre: 'Tâm lý xã hội / Drama',
      style,
      logline: 'Tóm tắt 1-2 câu gây tò mò cho người xem.',
      fullStoryArc: 'Tóm tắt trọn vẹn diễn biến từ mở đầu, cao trào tới cái kết.',
      characters: [
        {
          id: 'linh',
          name: 'Linh',
          role: 'Nữ chính',
          gender: 'female',
          region: 'south',
          voiceDescription: 'Giọng nữ trẻ 25 tuổi, ấm áp, tự nhiên',
          flowVoice: 'Aoede',
          faceIdentityEn: '25-year-old Vietnamese woman, oval face, dark brown eyes, natural eyebrows, light warm skin',
          defaultOutfitEn: 'beige blazer over white blouse',
          imagePromptEn: 'Photorealistic 1:1 tight head-and-neck close-up headshot from the neck up of a 25-year-old Vietnamese woman, cropped at base of neck, no clothing, soft natural daylight, neutral studio background, no text, no watermark'
        }
      ],
      settings: [
        {
          id: 'quan_ca_phe',
          name: 'Quán cà phê góc phố',
          descriptionVi: 'Quán cà phê ấm cúng với bàn gỗ và cửa kính lớn',
          settingDescriptionEn: 'Cozy modern Vietnamese cafe interior with wooden tables and large glass windows',
          lightingMoodEn: 'Warm late afternoon sunlight',
          imagePromptEn: 'Photorealistic 9:16 vertical cinematic establishing shot of an empty cozy Vietnamese cafe interior, warm sunlight, no people, no text, no watermark'
        }
      ],
      episodes: [
        {
          episodeNumber: 1,
          title: 'Tập 1: Mở đầu bất ngờ',
          summaryVi: 'Tóm tắt diễn biến tập 1.',
          cliffhangerVi: 'Điểm móc cuối tập.',
          targetDurationSeconds: targetSec,
          estimatedScenes: Math.max(6, Math.ceil(targetSec / 10)),
          characterIds: ['linh'],
          settingIds: ['quan_ca_phe'],
          outfitNotesVi: 'Linh mặc blazer màu be.'
        }
      ]
    }, null, 2);
  }

  function renderBible(film, busy = false) {
    const host = $('sf-bible-output');
    const currentFilmId = film?.id || null;
    if (bibleImportFilmId !== currentFilmId) {
      bibleImportFilmId = currentFilmId;
      bibleImportOpen = false;
      bibleImportDraft = '';
    }

    host.replaceChildren();

    if (bibleImportOpen) {
      const importBox = el('div', null, 'sf-json-import-box');
      importBox.style.marginTop = '0';
      importBox.style.marginBottom = '14px';
      importBox.append(
        el('h4', 'Nhập kịch bản tổng thể JSON thủ công'),
        el('p', 'Dán JSON kịch bản tổng thể (hoặc khối ```json ... ```) gồm title, characters, settings và episodes (> 1 phút/tập).', 'sf-toolbar-note')
      );
      if (film?.episodes?.length || film?.characters?.some(c => c.asset?.status === 'ready')) {
        importBox.append(el('div', 'Lưu ý: Áp dụng kịch bản tổng thể JSON mới sẽ thay thế danh sách nhân vật, bối cảnh và các tập phim hiện tại của dự án này.', 'sf-json-warn'));
      }

      const jsonTextarea = el('textarea', null, 'sf-json-textarea');
      jsonTextarea.placeholder = 'Dán JSON kịch bản tổng thể vào đây: { "title": "...", "characters": [...], "settings": [...], "episodes": [...] }';
      jsonTextarea.value = bibleImportDraft;
      jsonTextarea.disabled = busy;
      jsonTextarea.oninput = () => { bibleImportDraft = jsonTextarea.value; };

      const toolsRow = el('div', null, 'sf-json-import-tools');
      const copyPromptBtn = el('button', 'Sao chép prompt lên kịch bản', 'secondary');
      copyPromptBtn.disabled = busy;
      copyPromptBtn.onclick = async () => {
        try {
          const res = await api(window.studio.shortfilmBiblePrompt({
            filmId: film?.id || null,
            config: readFormConfig()
          }));
          await navigator.clipboard.writeText(res.prompt || '');
          notify('Đã sao chép prompt lên kịch bản tổng thể. Hãy dán vào AI rồi lấy JSON dán lại vào đây.');
        } catch (error) {
          notify(error.message);
        }
      };

      const hasExistingBible = Boolean(film?.episodes?.length && film?.characters?.length && film?.settings?.length);
      const insertSampleBtn = el('button', hasExistingBible ? 'Chèn JSON hiện tại' : 'Chèn JSON mẫu', 'secondary');
      insertSampleBtn.disabled = busy;
      insertSampleBtn.onclick = () => {
        bibleImportDraft = buildSampleBibleJson(film, readFormConfig());
        jsonTextarea.value = bibleImportDraft;
      };

      const fileInput = document.createElement('input');
      fileInput.type = 'file';
      fileInput.accept = '.json,application/json';
      fileInput.hidden = true;
      fileInput.onchange = async () => {
        const file = fileInput.files?.[0];
        if (!file) return;
        try {
          bibleImportDraft = await file.text();
          jsonTextarea.value = bibleImportDraft;
          notify(`Đã nạp file ${file.name}. Bấm "Áp dụng JSON kịch bản tổng thể" để lưu.`);
        } catch (error) {
          notify(error.message);
        } finally {
          fileInput.value = '';
        }
      };

      const pickFileBtn = el('button', 'Chọn file .json', 'secondary');
      pickFileBtn.disabled = busy;
      pickFileBtn.onclick = () => fileInput.click();

      toolsRow.append(copyPromptBtn, insertSampleBtn, pickFileBtn, fileInput);
      importBox.append(toolsRow, jsonTextarea);

      const footerActions = el('div', null, 'sf-scene-actions');
      const applyBtn = el('button', '✓ Áp dụng JSON kịch bản tổng thể');
      applyBtn.disabled = busy;
      applyBtn.onclick = async () => {
        if (!jsonTextarea.value.trim()) {
          notify('Hãy dán nội dung JSON hoặc chọn file .json trước khi áp dụng.');
          return;
        }
        await runAction(async () => {
          const r = await window.studio.shortfilmImportBible({
            filmId: film?.id || null,
            config: readFormConfig(),
            raw: jsonTextarea.value
          });
          if (r.ok) {
            bibleImportOpen = false;
            bibleImportDraft = '';
          }
          return r;
        }, 'Đã áp dụng kịch bản tổng thể JSON.');
      };

      const closeImportBtn = el('button', 'Đóng', 'quiet-button');
      closeImportBtn.disabled = busy;
      closeImportBtn.onclick = () => {
        bibleImportOpen = false;
        render(true);
      };

      footerActions.append(applyBtn, closeImportBtn);
      importBox.append(footerActions);
      host.append(importBox);
    }

    if (!film || !film.episodes?.length) {
      const empty = el('div', null, 'sf-empty');
      empty.innerHTML = 'Chưa có kịch bản tổng thể. Bấm <strong>AI tổng hợp chủ đề hot &amp; Lên kịch bản phim</strong> hoặc <strong>Nhập JSON kịch bản thủ công</strong> để bắt đầu.';
      host.append(empty);
      return;
    }
    if (film.trendAnalysis) {
      const trend = el('div', null, 'sf-trend-box');
      trend.append(el('strong', 'PHÂN TÍCH CHỦ ĐỀ HOT (AI TỔNG HỢP)'), el('div', film.trendAnalysis));
      host.append(trend);
    }
    host.append(
      el('h2', `${film.title} (${film.episodes.length} tập · 9:16)`),
      el('p', `${film.genre || 'Phim ngắn'} · ${film.style || ''}`, 'sf-toolbar-note')
    );
    if (film.logline) {
      const p = el('p', film.logline, 'sf-arc-text');
      p.style.fontWeight = '500';
      host.append(p);
    }
    if (film.fullStoryArc) {
      host.append(el('h3', 'Cốt truyện trọn vẹn (từ mở đầu đến kết thúc)'), el('p', film.fullStoryArc, 'sf-arc-text'));
    }
    host.append(el('h3', `Phân chia ${film.episodes.length} tập phim (mỗi tập > 1 phút)`));
    const list = el('div', null, 'sf-ep-overview-list');
    for (const ep of film.episodes) {
      const card = el('div', null, 'sf-ep-overview-card');
      card.append(
        el('strong', `Tập ${ep.episodeNumber}: ${ep.title}`),
        el('div', ep.summaryVi),
        el('small', `${ep.targetDurationSeconds ? `Mục tiêu: ~${ep.targetDurationSeconds}s${ep.estimatedScenes ? ` (${ep.estimatedScenes} cảnh)` : ''}` : 'Thời lượng & số cảnh: AI tự quyết định (>1 phút)'} · Nhân vật: ${(ep.characterIds || []).join(', ')}`),
        ep.outfitNotesVi ? el('small', `Trang phục & tóc: ${ep.outfitNotesVi}`) : ''
      );
      list.append(card);
    }
    host.append(list);
  }

  function renderAssetGroup(film, kind, title, items, busy) {
    const frag = document.createDocumentFragment();
    frag.append(el('h3', `${title} (${items.filter(i => i.asset?.status === 'ready').length}/${items.length})`, 'sf-asset-section-title'));
    const grid = el('div', null, 'sf-asset-grid');
    for (const item of items) {
      const st = item.asset?.status || 'pending';
      const card = el('article', null, 'sf-asset-card');
      card.dataset.status = st;

      const preview = el('div', null, 'sf-asset-preview');
      if (st === 'ready' && item.asset?.file) {
        const img = document.createElement('img');
        img.src = `studio-media://shortfilm-asset/${encodeURIComponent(film.id)}/${kind}/${encodeURIComponent(item.id)}?t=${encodeURIComponent(item.asset.updatedAt || '1')}`;
        img.alt = item.name;
        preview.append(img);
      } else {
        preview.append(el('span', st === 'generating' ? 'Gemini đang vẽ ảnh…' : 'Chưa có ảnh tham chiếu'));
      }
      const badgeText = st === 'ready'
        ? (item.asset?.watermarkRemoved ? '✓ Đã xóa watermark' : '✓ Đã có ảnh')
        : st === 'generating' ? 'Đang tạo…'
        : st === 'failed' ? 'Lỗi tạo ảnh' : 'Chờ tạo';
      preview.append(el('span', badgeText, `sf-asset-badge ${st}`));
      card.append(preview);

      const info = el('div', null, 'sf-asset-info');
      const plushSilent = isPlushSilent(film);
      const wartimeNostalgia = !plushSilent && isWartimeNostalgia(film);
      info.append(
        el('strong', `${item.name} (${item.id})`),
        el('p', kind === 'character'
          ? (plushSilent
            ? `${item.role || ''} · Không lời thoại · Tạo hình gấu bông: ${item.faceIdentityEn || ''}`
            : wartimeNostalgia
              ? `${item.role || ''} · Giọng: ${item.voiceDescription || 'Tự nhiên'} · Trang phục cố định: ${item.defaultOutfitEn || ''} · Khuôn mặt: ${item.faceIdentityEn || ''}`
              : `${item.role || ''} · Giọng: ${item.voiceDescription || 'Tự nhiên'} · Khuôn mặt: ${item.faceIdentityEn || ''}`)
          : `${item.descriptionVi || item.settingDescriptionEn || ''}`)
      );

      if (item.asset?.error) {
        info.append(el('div', item.asset.error, 'sf-asset-error'));
      }

      const details = el('details', null, 'sf-asset-prompt');
      details.append(el('summary', 'Xem / sửa prompt tạo ảnh'));
      const ta = el('textarea');
      ta.value = item.imagePromptEn || '';
      const savePromptBtn = el('button', 'Lưu prompt', 'secondary');
      savePromptBtn.style.marginTop = '6px';
      savePromptBtn.disabled = busy;
      savePromptBtn.onclick = () => runAction(() => window.studio.shortfilmUpdateAssetPrompt({
        filmId: film.id,
        kind,
        id: item.id,
        imagePromptEn: ta.value
      }), 'Đã lưu prompt ảnh.');
      details.append(ta, savePromptBtn);
      info.append(details);

      const actions = el('div', null, 'sf-asset-actions');
      const genBtn = el('button', st === 'ready' ? 'Tạo lại (Gemini)' : st === 'failed' ? '↻ Thử lại' : 'Tạo ảnh (Gemini)');
      genBtn.disabled = busy;
      genBtn.onclick = () => runAction(() => window.studio.shortfilmGenerateAssets({
        filmId: film.id,
        only: { kind, id: item.id }
      }));

      const pickBtn = el('button', 'Chọn từ máy', 'secondary');
      pickBtn.disabled = busy;
      pickBtn.onclick = () => runAction(() => window.studio.shortfilmPickAsset({
        filmId: film.id,
        kind,
        id: item.id
      }));

      actions.append(genBtn, pickBtn);
      if (st === 'ready' && item.asset?.file) {
        const openBtn = el('button', 'Mở ảnh', 'quiet-button');
        openBtn.onclick = () => runAction(() => window.studio.shortfilmOpenOutput({ filmId: film.id, kind, id: item.id }));
        actions.append(openBtn);
      }
      info.append(actions);
      card.append(info);
      grid.append(card);
    }
    frag.append(grid);
    return frag;
  }

  function renderAssets(film, busy) {
    const host = $('sf-assets-content');
    const noteEl = $('sf-pane-assets')?.querySelector('.sf-toolbar-note');
    const plushSilent = isPlushSilent(film);
    const wartimeNostalgia = !plushSilent && isWartimeNostalgia(film);
    if (noteEl) {
      noteEl.innerHTML = plushSilent
        ? 'Ảnh được tạo trực tiếp trên trình duyệt <strong>Gemini</strong> và tự động <strong>xóa watermark</strong>. Ảnh gấu bông thật chụp <strong>nguyên thân chất liệu vải bông</strong> trên nền sạch để giữ nhất quán kích thước, màu lông và đường may qua mọi cảnh.'
        : wartimeNostalgia
          ? 'Ảnh được tạo trực tiếp trên trình duyệt <strong>Gemini</strong> và tự động <strong>xóa watermark</strong>. Ảnh nhân vật tạo <strong>cả khuôn mặt lẫn trang phục chuẩn thời kháng chiến 1945–1975</strong> (không đồ vật/trang điểm hiện đại) để Flow giữ đồng nhất trang phục xuyên suốt tập phim.'
          : 'Ảnh được tạo trực tiếp trên trình duyệt <strong>Gemini</strong> và tự động <strong>xóa watermark</strong>. Ảnh nhân vật chỉ chụp khuôn mặt từ cổ trở lên (không kèm trang phục) để giữ nhất quán mặt mà không làm sai đồ theo từng cảnh.';
    }
    $('sf-generate-all-assets').disabled = busy || !film || (!film.characters?.length && !film.settings?.length);
    if (!film || (!film.characters?.length && !film.settings?.length)) {
      host.innerHTML = '<div class="sf-empty">Chưa có danh sách nhân vật và bối cảnh. Hãy hoàn tất bước <strong>1. Chủ đề &amp; Kịch bản phim</strong> trước.</div>';
      return;
    }
    host.replaceChildren(
      renderAssetGroup(
        film,
        'character',
        plushSilent
          ? 'Nhân vật gấu bông thật (ảnh nguyên thân vải bông thật)'
          : wartimeNostalgia
            ? 'Nhân vật thời kháng chiến (ảnh kèm trang phục chuẩn thời kỳ · giữ đồng nhất xuyên suốt tập)'
            : 'Nhân vật (chỉ khuôn mặt từ cổ trở lên · không kèm trang phục)',
        film.characters || [],
        busy
      ),
      renderAssetGroup(film, 'setting', 'Bối cảnh chính (không gian tham chiếu)', film.settings || [], busy)
    );
  }

  function renderEpisodes(film, busy) {
    const host = $('sf-episodes-content');
    const hasEps = Boolean(film?.episodes?.length);
    $('sf-generate-all-scripts').disabled = busy || !hasEps;
    $('sf-produce-all-episodes').disabled = busy || !hasEps;
    if (!hasEps) {
      host.innerHTML = '<div class="sf-empty">Chưa có danh sách tập phim. Hãy hoàn tất bước <strong>1. Chủ đề &amp; Kịch bản phim</strong> trước.</div>';
      return;
    }
    if (!film.episodes.some(e => e.id === selectedEpisodeId)) {
      selectedEpisodeId = film.episodes[0].id;
    }
    if (selectedMergeFilmId !== film.id) {
      selectedMergeFilmId = film.id;
      selectedMergeIds.clear();
      mergeCustomTitle = '';
      importPanelEpisodeId = null;
      importDraftText = '';
      resetDownloadedByEp.clear();
    }
    const completedEps = film.episodes.filter(e => e.status === 'completed' && e.output?.file);
    const completedSet = new Set(completedEps.map(e => e.id));
    for (const id of [...selectedMergeIds]) {
      if (!completedSet.has(id)) selectedMergeIds.delete(id);
    }

    const layout = el('div', null, 'sf-episodes-wrap');

    // Multi-episode merge toolbar
    const mergeBar = el('div', null, 'sf-merge-bar');
    const mergeInfo = el('div', null, 'sf-merge-info');
    mergeInfo.append(
      el('strong', 'Ghép nhiều tập thành video dài (giữ nguyên chất lượng 1080p)'),
      el('span', completedEps.length
        ? `Đã chọn ${selectedMergeIds.size}/${completedEps.length} tập đã hoàn tất để ghép.`
        : 'Cần ít nhất 2 tập đã sản xuất xong để ghép thành 1 video dài.')
    );
    const mergeControls = el('div', null, 'sf-merge-controls');
    const titleInput = el('input');
    titleInput.type = 'text';
    titleInput.placeholder = 'Tên video ghép (tùy chọn)…';
    titleInput.value = mergeCustomTitle;
    titleInput.disabled = busy;
    titleInput.oninput = () => { mergeCustomTitle = titleInput.value; };

    const selectDoneBtn = el('button', 'Chọn tất cả tập xong', 'secondary');
    selectDoneBtn.disabled = busy || completedEps.length < 2;
    selectDoneBtn.onclick = () => {
      for (const ep of completedEps) selectedMergeIds.add(ep.id);
      render(true);
    };

    const clearMergeBtn = el('button', 'Bỏ chọn', 'quiet-button');
    clearMergeBtn.disabled = busy || !selectedMergeIds.size;
    clearMergeBtn.onclick = () => {
      selectedMergeIds.clear();
      render(true);
    };

    const mergeBtn = el('button', selectedMergeIds.size >= 2 ? `🎬 Ghép ${selectedMergeIds.size} tập thành video dài` : '🎬 Ghép các tập đã chọn');
    mergeBtn.disabled = busy || selectedMergeIds.size < 2;
    mergeBtn.onclick = () => runAction(() => window.studio.shortfilmMergeEpisodes({
      filmId: film.id,
      episodeIds: [...selectedMergeIds],
      title: mergeCustomTitle.trim()
    }));

    mergeControls.append(titleInput, selectDoneBtn, clearMergeBtn, mergeBtn);
    mergeBar.append(mergeInfo, mergeControls);
    layout.append(mergeBar);

    if (film.compilations?.length) {
      const compBox = el('div', null, 'sf-compilations');
      compBox.append(el('h3', `Video dài đã ghép (${film.compilations.length})`));
      for (const comp of film.compilations) {
        const row = el('div', null, 'sf-compilation-row');
        const durSec = Math.round(comp.metadata?.duration || 0);
        const mins = Math.floor(durSec / 60);
        const secs = durSec % 60;
        const durLabel = mins ? `${mins}p ${String(secs).padStart(2, '0')}s` : `${secs}s`;
        const textBox = el('div');
        textBox.append(
          el('strong', comp.title || 'Video ghép'),
          el('span', ` · Tập ${(comp.episodeNumbers || []).join(', ')} · ${comp.metadata?.width || 1080}×${comp.metadata?.height || 1920} · ${durLabel}`, 'sf-toolbar-note')
        );
        const openCompBtn = el('button', 'Mở file video', 'secondary');
        openCompBtn.onclick = () => runAction(() => window.studio.shortfilmOpenOutput({ filmId: film.id, compilationId: comp.id }));
        row.append(textBox, openCompBtn);
        compBox.append(row);
      }
      layout.append(compBox);
    }

    const splitLayout = el('div', null, 'sf-episodes-layout');
    const listCol = el('div', null, 'sf-ep-list');
    for (const ep of film.episodes) {
      const rowWrap = el('div', null, 'sf-ep-row-wrap');
      const chk = el('input');
      chk.type = 'checkbox';
      chk.className = 'sf-ep-check';
      chk.title = completedSet.has(ep.id) ? 'Chọn tập này để ghép thành video dài' : 'Chỉ chọn được tập đã hoàn tất';
      chk.disabled = busy || !completedSet.has(ep.id);
      chk.checked = selectedMergeIds.has(ep.id);
      chk.onclick = e => e.stopPropagation();
      chk.onchange = () => {
        if (chk.checked) selectedMergeIds.add(ep.id);
        else selectedMergeIds.delete(ep.id);
        render(true);
      };

      const btn = el('button', null, 'sf-ep-item' + (ep.id === selectedEpisodeId ? ' selected' : ''));
      btn.dataset.status = ep.status || 'pending';
      const top = el('div', null, 'sf-ep-item-top');
      const statusWrap = el('div', null, 'sf-scene-tags');
      if (ep.flowProfileMismatch) {
        statusWrap.append(el('span', 'Khác profile', 'sf-tag warn'));
      }
      statusWrap.append(el('span', STATE_TEXT[ep.status] || ep.status, 'sf-tag' + (ep.status === 'completed' ? ' ok' : ep.status === 'error' ? ' err' : '')));
      top.append(
        el('strong', `Tập ${ep.episodeNumber}: ${ep.title}`),
        statusWrap
      );
      const durText = ep.storyboard
        ? `${ep.storyboard.scenes.length} cảnh · ${ep.storyboard.totalDurationSeconds}s`
        : (ep.targetDurationSeconds ? `Dự kiến ~${ep.targetDurationSeconds}s` : 'AI tự chia cảnh (>1p)');
      const meta = el('div', `${durText} · ${ep.done?.length || 0}/5 bước`, 'sf-ep-item-meta');
      const dots = el('div', null, 'sf-ep-dots');
      for (const st of ['script', 'videos', 'upscale', 'cleanup', 'merge']) {
        const dot = el('span', null, 'sf-ep-dot');
        if (ep.done?.includes(st)) dot.classList.add('done');
        else if (ep.stage === st && ep.status === 'error') dot.classList.add('error');
        else if (ep.stage === st && ep.status === 'running') dot.classList.add('current');
        dots.append(dot);
      }
      btn.append(top, meta, dots);
      btn.onclick = () => {
        if (selectedEpisodeId !== ep.id) {
          importPanelEpisodeId = null;
          importDraftText = '';
        }
        selectedEpisodeId = ep.id;
        render(true);
      };
      rowWrap.append(chk, btn);
      listCol.append(rowWrap);
    }

    const ep = film.episodes.find(e => e.id === selectedEpisodeId) || film.episodes[0];
    const detail = el('div', null, 'sf-ep-detail');

    const headRow = el('div', null, 'sf-toolbar');
    headRow.style.marginBottom = '0';
    const titleBox = el('div');
    titleBox.append(
      el('h2', `Tập ${ep.episodeNumber}: ${ep.title}`),
      el('p', ep.summaryVi, 'sf-toolbar-note')
    );
    const epActions = el('div', null, 'project-actions');

    const scriptBtn = el('button', ep.storyboard ? 'Viết lại kịch bản tập' : 'Tạo kịch bản tập', 'secondary');
    scriptBtn.disabled = busy;
    scriptBtn.onclick = () => runAction(() => window.studio.shortfilmGenerateScripts({ filmId: film.id, episodeId: ep.id }));

    const importJsonBtn = el('button', 'Nhập JSON kịch bản', 'secondary');
    importJsonBtn.disabled = busy;
    importJsonBtn.onclick = () => {
      if (importPanelEpisodeId === ep.id) {
        importPanelEpisodeId = null;
      } else {
        importPanelEpisodeId = ep.id;
        importDraftText = '';
      }
      render(true);
    };

    const prodLabel = ep.status === 'error' ? '↻ Thử lại bước lỗi'
      : ep.status === 'paused' ? 'Tiếp tục sản xuất'
      : ep.status === 'completed' ? 'Đã hoàn tất'
      : '▶ Sản xuất tập này (1080p)';
    const prodBtn = el('button', prodLabel);
    prodBtn.disabled = busy || ep.status === 'completed';
    prodBtn.onclick = () => runAction(() => window.studio.shortfilmProduce({ filmId: film.id, episodeId: ep.id }));

    epActions.append(scriptBtn, importJsonBtn, prodBtn);
    if (ep.output?.file) {
      const openBtn = el('button', 'Mở file tập phim', 'secondary');
      openBtn.onclick = () => runAction(() => window.studio.shortfilmOpenOutput({ filmId: film.id, episodeId: ep.id }));
      epActions.append(openBtn);
    }
    headRow.append(titleBox, epActions);
    detail.append(headRow);

    const stepsOl = el('ol', null, 'sf-stage-steps');
    for (const [key, label] of Object.entries(STAGE_LABELS)) {
      const li = el('li', `${ep.done?.includes(key) ? '✓ ' : ''}${label}`);
      li.dataset.state = ep.done?.includes(key) ? 'done'
        : (ep.stage === key && ep.status === 'error') ? 'error'
        : (ep.stage === key && ep.status === 'running') ? 'current' : 'pending';
      stepsOl.append(li);
    }
    detail.append(stepsOl);

    const activeProfileLabel = formatProfileLabel(state?.activeProfile);
    const mismatchedAll = findMismatchedEpisodes(film);
    const hasLinkedFlow = Boolean(ep.flowProject?.url || ep.flowProject?.pendingCreation);
    const showSwitchControls = ep.status !== 'completed' && (ep.flowProfileMismatch || hasLinkedFlow || (ep.status === 'error' && ['videos', 'upscale'].includes(ep.stage)));

    if (ep.status !== 'completed') {
      const flowBar = el('div', null, 'sf-flow-project-bar');
      flowBar.dataset.state = ep.flowProfileMismatch ? 'mismatch' : (hasLinkedFlow ? 'linked' : 'fresh');

      const flowInfo = el('div', null, 'sf-flow-project-info');
      if (ep.flowProfileMismatch) {
        const oldLabel = formatProfileLabel(ep.flowProject);
        flowInfo.append(
          el('strong', '⚠ Project Flow đang gắn thuộc profile cũ'),
          el('span', `Profile cũ: ${oldLabel} → Profile hiện tại: ${activeProfileLabel}`)
        );
        if (ep.flowProject?.url) {
          const urlSpan = el('span', `Project cũ: ${ep.flowProject.url}`, 'sf-flow-url');
          urlSpan.title = ep.flowProject.url;
          flowInfo.append(urlSpan);
        }
        if (ep.downloadedScenesCount > 0) {
          flowInfo.append(el(
            'span',
            `Đã tải ${ep.downloadedScenesCount} cảnh.${ep.has720OnlyDownloaded ? ' Lưu ý: cảnh 720p tạo ở profile cũ chỉ tải 1080p được trên profile cũ; nếu không dùng lại profile cũ, hãy chọn "Tạo lại cả cảnh đã tải".' : ''}`,
            'sf-flow-note'
          ));
        }
      } else if (hasLinkedFlow) {
        const boundLabel = formatProfileLabel(ep.flowProject);
        flowInfo.append(
          el('strong', 'Project Flow đang liên kết'),
          el('span', `Profile: ${boundLabel}${ep.flowProject?.url ? ` · ${ep.flowProject.url}` : ' · đang khởi tạo'}`)
        );
      } else {
        flowInfo.append(
          el('strong', `Profile đang dùng: ${activeProfileLabel}`),
          el('span', 'Sẽ tự động tạo project Flow mới trên profile này khi bắt đầu tạo cảnh.')
        );
      }
      flowBar.append(flowInfo);

      if (showSwitchControls) {
        const flowActions = el('div', null, 'sf-flow-project-actions');
        const epResetChecked = Boolean(resetDownloadedByEp.get(ep.id));
        if (ep.downloadedScenesCount > 0) {
          const resetLabel = el('label', null, 'sf-flow-reset-check');
          const resetChk = el('input');
          resetChk.type = 'checkbox';
          resetChk.checked = epResetChecked;
          resetChk.disabled = busy;
          resetChk.onchange = () => {
            resetDownloadedByEp.set(ep.id, resetChk.checked);
            render(true);
          };
          resetLabel.append(resetChk, document.createTextNode(`Tạo lại cả ${ep.downloadedScenesCount} cảnh đã tải`));
          flowActions.append(resetLabel);
        }

        if (ep.flowProfileMismatch) {
          const switchAndRunBtn = el('button', '⇄ Chuyển sang project Flow mới & sản xuất tiếp');
          switchAndRunBtn.disabled = busy;
          switchAndRunBtn.onclick = () => runAction(() => window.studio.shortfilmSwitchFlowProject({
            filmId: film.id,
            episodeId: ep.id,
            resetDownloaded: Boolean(resetDownloadedByEp.get(ep.id)),
            startProduce: true
          }), `Đã chuyển Tập ${ep.episodeNumber} sang project Flow mới trên profile ${activeProfileLabel}.`);

          const switchOnlyBtn = el('button', 'Chỉ đổi project mới', 'secondary');
          switchOnlyBtn.disabled = busy;
          switchOnlyBtn.onclick = () => runAction(() => window.studio.shortfilmSwitchFlowProject({
            filmId: film.id,
            episodeId: ep.id,
            resetDownloaded: Boolean(resetDownloadedByEp.get(ep.id)),
            startProduce: false
          }), `Đã gỡ liên kết project cũ cho Tập ${ep.episodeNumber}. Lần chạy tiếp theo sẽ tạo project mới trên ${activeProfileLabel}.`);

          flowActions.append(switchAndRunBtn, switchOnlyBtn);
        } else {
          const switchBtn = el('button', '⇄ Chuyển sang project Flow mới', 'secondary');
          switchBtn.disabled = busy;
          switchBtn.onclick = () => runAction(() => window.studio.shortfilmSwitchFlowProject({
            filmId: film.id,
            episodeId: ep.id,
            resetDownloaded: Boolean(resetDownloadedByEp.get(ep.id)),
            startProduce: false
          }), `Đã gỡ liên kết project Flow cũ của Tập ${ep.episodeNumber}. Lần chạy tiếp theo sẽ tạo project mới trên ${activeProfileLabel}.`);
          flowActions.append(switchBtn);
        }

        if (mismatchedAll.length > 1) {
          const switchAllBtn = el('button', `Chuyển tất cả (${mismatchedAll.length} tập)`, 'quiet-button');
          switchAllBtn.disabled = busy;
          switchAllBtn.onclick = () => runAction(() => window.studio.shortfilmSwitchFlowProject({
            filmId: film.id,
            episodeId: null,
            resetDownloaded: false,
            startProduce: false
          }), `Đã chuyển ${mismatchedAll.length} tập chưa hoàn tất sang project Flow mới trên ${activeProfileLabel}.`);
          flowActions.append(switchAllBtn);
        }

        flowBar.append(flowActions);
      }

      detail.append(flowBar);
    }

    if (importPanelEpisodeId === ep.id) {
      const importBox = el('div', null, 'sf-json-import-box');
      const charIdsText = (film.characters || []).map(c => c.id).join(', ') || '(chưa có)';
      const setIdsText = (film.settings || []).map(s => s.id).join(', ') || '(chưa có)';
      importBox.append(
        el('h4', `Nhập kịch bản JSON thủ công — Tập ${ep.episodeNumber}`),
        el('p', `Mã nhân vật hợp lệ: ${charIdsText} · Mã bối cảnh: ${setIdsText} · Yêu cầu 5–40 cảnh, tổng thời lượng > 60 giây.`, 'sf-toolbar-note')
      );

      if ((ep.scenesProgress || []).some(p => p.status === 'downloaded') || ep.status === 'completed') {
        importBox.append(el('div', 'Lưu ý: Áp dụng kịch bản JSON mới sẽ đặt lại tiến trình tạo video hiện tại của tập này để chạy lại theo kịch bản mới.', 'sf-json-warn'));
      }

      const jsonTextarea = el('textarea', null, 'sf-json-textarea');
      jsonTextarea.placeholder = 'Dán JSON kịch bản tập vào đây: dạng { "title": "...", "scenes": [...] } hoặc mảng [ ... ] (có thể dán nguyên khối ```json ... ```).';
      jsonTextarea.value = importDraftText;
      jsonTextarea.disabled = busy;
      jsonTextarea.oninput = () => { importDraftText = jsonTextarea.value; };

      const toolsRow = el('div', null, 'sf-json-import-tools');
      const copyPromptBtn = el('button', 'Sao chép prompt viết kịch bản', 'secondary');
      copyPromptBtn.disabled = busy;
      copyPromptBtn.onclick = async () => {
        try {
          const res = await api(window.studio.shortfilmEpisodePrompt({ filmId: film.id, episodeId: ep.id }));
          await navigator.clipboard.writeText(res.prompt || '');
          notify(`Đã sao chép prompt kịch bản Tập ${ep.episodeNumber}. Hãy dán vào AI rồi lấy JSON dán lại vào đây.`);
        } catch (error) {
          notify(error.message);
        }
      };

      const insertSampleBtn = el('button', ep.storyboard?.scenes?.length ? 'Chèn JSON hiện tại' : 'Chèn JSON mẫu', 'secondary');
      insertSampleBtn.disabled = busy;
      insertSampleBtn.onclick = () => {
        importDraftText = buildSampleEpisodeJson(film, ep);
        jsonTextarea.value = importDraftText;
      };

      const fileInput = document.createElement('input');
      fileInput.type = 'file';
      fileInput.accept = '.json,application/json';
      fileInput.hidden = true;
      fileInput.onchange = async () => {
        const file = fileInput.files?.[0];
        if (!file) return;
        try {
          importDraftText = await file.text();
          jsonTextarea.value = importDraftText;
          notify(`Đã nạp file ${file.name}. Bấm "Áp dụng JSON kịch bản" để lưu.`);
        } catch (error) {
          notify(error.message);
        } finally {
          fileInput.value = '';
        }
      };

      const pickFileBtn = el('button', 'Chọn file .json', 'secondary');
      pickFileBtn.disabled = busy;
      pickFileBtn.onclick = () => fileInput.click();

      toolsRow.append(copyPromptBtn, insertSampleBtn, pickFileBtn, fileInput);
      importBox.append(toolsRow, jsonTextarea);

      const footerActions = el('div', null, 'sf-scene-actions');
      const applyBtn = el('button', '✓ Áp dụng JSON kịch bản');
      applyBtn.disabled = busy;
      applyBtn.onclick = async () => {
        if (!jsonTextarea.value.trim()) {
          notify('Hãy dán nội dung JSON hoặc chọn file .json trước khi áp dụng.');
          return;
        }
        await runAction(async () => {
          const r = await window.studio.shortfilmImportEpisodeScript({
            filmId: film.id,
            episodeId: ep.id,
            raw: jsonTextarea.value
          });
          if (r.ok) {
            importPanelEpisodeId = null;
            importDraftText = '';
          }
          return r;
        }, `Đã áp dụng kịch bản JSON cho Tập ${ep.episodeNumber}.`);
      };

      const closeImportBtn = el('button', 'Đóng', 'quiet-button');
      closeImportBtn.disabled = busy;
      closeImportBtn.onclick = () => {
        importPanelEpisodeId = null;
        render(true);
      };

      footerActions.append(applyBtn, closeImportBtn);
      importBox.append(footerActions);
      detail.append(importBox);
    }

    if (ep.error) {
      detail.append(el('div', `Lỗi tại bước ${STAGE_LABELS[ep.stage] || ep.stage}: ${ep.error}`, 'sf-asset-error'));
    } else if (ep.detail) {
      detail.append(el('p', ep.detail, 'sf-toolbar-note'));
    }

    if (ep.outfitNotesVi) {
      detail.append(el('p', `Trang phục & kiểu tóc tập này: ${ep.outfitNotesVi}`, 'sf-toolbar-note'));
    }

    if (ep.storyboard?.scenes?.length) {
      detail.append(el('h3', `Kịch bản chi tiết (${ep.storyboard.scenes.length} cảnh · tổng ${ep.storyboard.totalDurationSeconds} giây)`));
      const BEAT_LABELS = {
        hook: 'Hook',
        escalation: 'Đẩy nhịp',
        turn: 'Bước ngoặt',
        climax: 'Cao trào',
        cliffhanger: 'Cliffhanger'
      };
      const sceneList = el('div', null, 'sf-scene-list');
      for (const sc of ep.storyboard.scenes) {
        const prog = (ep.scenesProgress || []).find(p => p.sceneId === sc.id);
        const row = el('div', null, 'sf-scene-row');
        const head = el('div', null, 'sf-scene-row-head');
        head.append(el('strong', `Cảnh ${sc.id} · ${sc.duration_seconds}s${sc.beat ? ` · ${BEAT_LABELS[sc.beat] || sc.beat}` : ''}`));
        const tags = el('div', null, 'sf-scene-tags');
        if (sc.shotType) tags.append(el('span', sc.shotType, 'sf-tag'));
        if (sc.cameraMove) tags.append(el('span', sc.cameraMove, 'sf-tag'));
        if (sc.characterIds?.length) tags.append(el('span', `NV: ${sc.characterIds.join(', ')}`, 'sf-tag'));
        if (sc.settingId) tags.append(el('span', `BC: ${sc.settingId}`, 'sf-tag'));
        if (prog?.status) {
          tags.append(el('span', `Flow: ${prog.status}${prog.upscale ? ` · 1080p: ${prog.upscale}` : ''}`, 'sf-tag' + (prog.status === 'downloaded' ? ' ok' : prog.error ? ' err' : '')));
        }
        head.append(tags);
        row.append(head, el('div', sc.description_vi));
        if (sc.outfitHairNote) row.append(el('div', `Trang phục/tóc: ${sc.outfitHairNote}`, 'sf-toolbar-note'));
        if (sc.voiceover_vi) row.append(el('div', `Tự sự: "${sc.voiceover_vi}"`, 'sf-toolbar-note'));
        const lines = (sc.audio?.dialogue || []).map(d => `${d.speaker}${d.delivery ? ` (${d.delivery})` : ''}: "${d.text}"`).join(' | ');
        if (lines) row.append(el('div', `Thoại: ${lines}`, 'sf-toolbar-note'));
        if (prog?.policyBlocked) {
          row.append(el('div', `Cảnh ${sc.id} bị Flow từ chối do chính sách nội dung (tín dụng đã/sẽ được Flow hoàn lại). Hãy chỉnh nhẹ prompt hoặc lời thoại bên dưới rồi bấm "Tạo lại cảnh này trên Flow".`, 'sf-asset-error'));
        } else if (prog?.error) {
          row.append(el('div', `Lỗi cảnh ${sc.id}: ${prog.error}`, 'sf-asset-error'));
        }

        const isProblemScene = Boolean(prog && ['needs_review', 'failed', 'download_failed'].includes(prog.status)) || Boolean(prog?.policyBlocked);
        const editor = el('details', null, 'sf-scene-editor');
        editor.open = isProblemScene;
        editor.append(el('summary', 'Xem / sửa prompt video & thoại'));
        const editorBody = el('div', null, 'sf-scene-editor-body');

        const promptLabel = el('label', 'Prompt video (English)');
        const promptTa = document.createElement('textarea');
        promptTa.value = sc.video_prompt_en || '';
        promptTa.disabled = busy;
        promptLabel.append(promptTa);
        editorBody.append(promptLabel);

        let voiceoverInput = null;
        if (sc.voiceover_vi || sc.audio?.narrator) {
          const voLabel = el('label', 'Lời dẫn / Tự sự (Voiceover tiếng Việt)');
          voiceoverInput = document.createElement('input');
          voiceoverInput.type = 'text';
          voiceoverInput.value = sc.voiceover_vi || '';
          voiceoverInput.disabled = busy;
          voLabel.append(voiceoverInput);
          editorBody.append(voLabel);
        }

        const dialogueInputs = (sc.audio?.dialogue || []).map(d => {
          const dLabel = el('label', `Thoại · ${d.speaker}${d.delivery ? ` (${d.delivery})` : ''}`);
          const dInput = document.createElement('input');
          dInput.type = 'text';
          dInput.value = d.text || '';
          dInput.disabled = busy;
          dLabel.append(dInput);
          editorBody.append(dLabel);
          return { speaker: d.speaker, delivery: d.delivery, input: dInput };
        });

        const collectSceneEdits = () => ({
          video_prompt_en: promptTa.value,
          ...(voiceoverInput ? { voiceover_vi: voiceoverInput.value } : {}),
          ...(dialogueInputs.length
            ? {
                dialogue: dialogueInputs.map(d => ({
                  speaker: d.speaker,
                  delivery: d.delivery,
                  text: d.input.value
                }))
              }
            : {})
        });

        const sceneActions = el('div', null, 'sf-scene-actions');
        const saveSceneBtn = el('button', 'Lưu prompt cảnh', 'secondary');
        saveSceneBtn.disabled = busy;
        saveSceneBtn.onclick = () => runAction(() => window.studio.shortfilmUpdateScene({
          filmId: film.id,
          episodeId: ep.id,
          sceneId: sc.id,
          ...collectSceneEdits()
        }), `Đã lưu prompt Cảnh ${sc.id}.`);
        sceneActions.append(saveSceneBtn);

        if (prog && ['needs_review', 'failed', 'download_failed', 'cancelled'].includes(prog.status)) {
          const recreateSceneBtn = el('button', '↻ Tạo lại cảnh này trên Flow');
          recreateSceneBtn.disabled = busy;
          recreateSceneBtn.onclick = () => runAction(() => window.studio.shortfilmRecreateScene({
            filmId: film.id,
            episodeId: ep.id,
            sceneId: sc.id,
            ...collectSceneEdits()
          }), `Đang tạo lại Cảnh ${sc.id} trên Flow…`);
          sceneActions.append(recreateSceneBtn);
        }

        editorBody.append(sceneActions);
        editor.append(editorBody);
        row.append(editor);
        sceneList.append(row);
      }
      detail.append(sceneList);
    } else {
      detail.append(el('div', 'Chưa có kịch bản chi tiết cho tập này. Bấm "Tạo kịch bản tập" hoặc bấm "Sản xuất tập này" để tự động viết và sản xuất.', 'sf-empty'));
    }

    const bodyScroll = section.querySelector('.sf-body')?.scrollTop || 0;
    splitLayout.append(listCol, detail);
    layout.append(splitLayout);
    host.replaceChildren(layout);
    const bodyEl = section.querySelector('.sf-body');
    if (bodyEl) bodyEl.scrollTop = bodyScroll;
  }

  function renderLogs(film) {
    const host = $('sf-logs-content');
    const filter = $('sf-log-filter').value;
    const events = (film?.events || []).filter(e => filter === 'all' || e.level === 'error').slice().reverse();
    if (!events.length) {
      host.innerHTML = '<div class="sf-empty">Chưa có nhật ký nào cho dự án phim ngắn này.</div>';
      return;
    }
    host.replaceChildren();
    for (const ev of events) {
      const row = el('div', null, 'sf-log-item');
      row.dataset.level = ev.level || 'info';
      const time = new Date(ev.time).toLocaleTimeString('vi-VN');
      row.append(
        el('div', `${time} · [${(ev.level || 'info').toUpperCase()}] · ${ev.stage || ''}`, 'sf-log-meta'),
        el('div', ev.message)
      );
      host.append(row);
    }
  }

  function render(force = false) {
    if (!state) return;
    if (!force && section.contains(document.activeElement) && ['TEXTAREA', 'INPUT'].includes(document.activeElement.tagName)) return;
    const sig = JSON.stringify({
      busy: state.busy,
      pause: state.pauseRequested,
      task: state.activeTask,
      activeProfile: state.activeProfile,
      activeId: state.activeId,
      films: state.films,
      film: state.film,
      tab: activeTab,
      ep: selectedEpisodeId,
      bibleImportOpen,
      mergeIds: [...selectedMergeIds],
      resetFlags: [...resetDownloadedByEp.entries()],
      logFilter: $('sf-log-filter')?.value
    });
    if (!force && sig === lastRenderSig) return;
    lastRenderSig = sig;

    const film = state.film;
    const busy = Boolean(state.busy);

    // Selector
    const select = $('sf-film-select');
    select.replaceChildren();
    if (!state.films?.length) {
      const opt = el('option', 'Chưa có phim ngắn — bấm + Phim mới');
      opt.value = '';
      select.append(opt);
    } else {
      for (const f of state.films) {
        const opt = el('option', `${f.title} (${f.completedEpisodes}/${f.episodesCount} tập)`);
        opt.value = f.id;
        select.append(opt);
      }
      select.value = state.activeId || '';
    }
    select.disabled = busy;
    $('sf-new-film').disabled = busy;
    $('sf-open-outputs').disabled = !film;
    $('sf-generate-bible-btn').disabled = busy;
    $('sf-toggle-import-bible-btn').disabled = busy;

    // Global pill & banner
    const pill = $('sf-global-pill');
    pill.textContent = busy ? (state.activeTask?.label || 'Đang xử lý…') : (STATE_TEXT[film?.status] || 'Sẵn sàng');

    const banner = $('sf-banner');
    const mismatchedEps = !busy ? findMismatchedEpisodes(film) : [];
    const erroredFlowEp = !busy && film?.status === 'error'
      ? (film.episodes || []).find(e => e.status === 'error' && (e.flowProfileMismatch || e.flowProject || ['videos', 'upscale'].includes(e.stage)))
      : null;
    const bState = busy ? 'running'
      : (film?.status === 'error' ? 'error'
      : mismatchedEps.length ? 'warning'
      : film?.status === 'completed' ? 'completed' : 'ready');
    banner.dataset.state = bState;
    $('sf-banner-title').textContent = busy
      ? `${state.activeTask?.label || 'Đang chạy'}${state.activeTask?.detail ? ` · ${state.activeTask.detail}` : ''}`
      : film?.status === 'error' ? 'Quy trình tạm dừng do có lỗi'
      : mismatchedEps.length ? 'Phát hiện đã chuyển sang profile mới'
      : film?.status === 'completed' ? `Đã hoàn tất toàn bộ ${film.episodes.length} tập phim 1080p!`
      : film ? `Dự án: ${film.title}` : 'Sẵn sàng sản xuất phim ngắn 9:16';
    const actionable = !busy && film?.status === 'error' ? findActionableSceneError(film) : null;
    const activeProfileText = formatProfileLabel(state?.activeProfile);
    $('sf-banner-msg').textContent = busy
      ? (state.pauseRequested ? 'Đang chờ thao tác hiện tại hoàn tất để tạm dừng…' : 'Đang tự động xử lý trên trình duyệt profile đang chọn.')
      : mismatchedEps.length && film?.status !== 'error'
      ? `${mismatchedEps.length === 1 ? `Tập ${mismatchedEps[0].episodeNumber}` : `${mismatchedEps.length} tập`} đang gắn project Flow của profile cũ, khác với profile hiện tại (${activeProfileText}). Bấm "Chuyển sang project Flow mới" để tạo project mới trên profile này.`
      : actionable?.sceneProgress?.policyBlocked
      ? `Cảnh ${actionable.sceneProgress.sceneId} (Tập ${actionable.episode.episodeNumber}) bị Flow từ chối do chính sách nội dung (tín dụng đã/sẽ được Flow hoàn lại). Hãy chỉnh nhẹ prompt hoặc lời thoại ở cảnh đó rồi bấm "Tạo lại cảnh này".`
      : film?.error || (film?.episodes?.length ? 'Theo dõi tiến trình, tạo ảnh tham chiếu và sản xuất từng tập hoặc toàn bộ series.' : 'Bấm "AI tổng hợp chủ đề hot & Lên kịch bản phim" để bắt đầu.');

    const switchFlowBtn = $('sf-switch-flow-btn');
    const switchTargetEp = mismatchedEps.length === 1 ? mismatchedEps[0] : (mismatchedEps.length === 0 ? erroredFlowEp : null);
    if (!busy && (mismatchedEps.length > 0 || erroredFlowEp)) {
      switchFlowBtn.hidden = false;
      switchFlowBtn.className = mismatchedEps.length > 0 ? '' : 'secondary';
      switchFlowBtn.textContent = mismatchedEps.length > 1
        ? `⇄ Chuyển ${mismatchedEps.length} tập sang project Flow mới`
        : '⇄ Chuyển sang project Flow mới';
      switchFlowBtn.onclick = () => runAction(() => window.studio.shortfilmSwitchFlowProject({
        filmId: film.id,
        episodeId: switchTargetEp ? switchTargetEp.id : null,
        resetDownloaded: false,
        startProduce: true
      }), `Đã chuyển sang project Flow mới trên profile ${activeProfileText}.`);
    } else {
      switchFlowBtn.hidden = true;
      switchFlowBtn.onclick = null;
    }

    $('sf-pause-btn').hidden = !busy;
    $('sf-pause-btn').disabled = Boolean(state.pauseRequested);
    const recreateBtn = $('sf-recreate-scene-btn');
    if (actionable) {
      recreateBtn.hidden = false;
      recreateBtn.textContent = `↻ Tạo lại cảnh ${actionable.sceneProgress.sceneId} (Tập ${actionable.episode.episodeNumber})`;
      recreateBtn.onclick = () => runAction(() => window.studio.shortfilmRecreateScene({
        filmId: film.id,
        episodeId: actionable.episode.id,
        sceneId: actionable.sceneProgress.sceneId
      }));
    } else {
      recreateBtn.hidden = true;
      recreateBtn.onclick = null;
    }
    $('sf-retry-btn').hidden = busy || film?.status !== 'error';
    $('sf-retry-btn').textContent = actionable?.sceneProgress?.status === 'needs_review' ? '↻ Đối soát lại' : '↻ Thử lại bước lỗi';

    // Tab badges
    const totalAssets = (film?.characters?.length || 0) + (film?.settings?.length || 0);
    const readyAssets = (film?.characters || []).filter(c => c.asset?.status === 'ready').length + (film?.settings || []).filter(s => s.asset?.status === 'ready').length;
    const totalEps = film?.episodes?.length || 0;
    const doneEps = (film?.episodes || []).filter(e => e.status === 'completed').length;
    const errCount = (film?.events || []).filter(e => e.level === 'error').length;

    $('sf-badge-bible').textContent = totalEps ? `${totalEps} tập` : 'Chưa có';
    $('sf-badge-assets').textContent = `${readyAssets}/${totalAssets}`;
    $('sf-badge-episodes').textContent = `${doneEps}/${totalEps}`;
    $('sf-badge-logs').textContent = errCount ? `${errCount} lỗi` : String((film?.events || []).length);

    syncFormFromFilm(film);
    if (activeTab === 'bible') renderBible(film, busy);
    if (activeTab === 'assets') renderAssets(film, busy);
    if (activeTab === 'episodes') renderEpisodes(film, busy);
    if (activeTab === 'logs') renderLogs(film);
  }

  async function refresh(force = false) {
    if (polling) return;
    polling = true;
    try {
      state = await api(window.studio.shortfilmStatus(state?.activeId || undefined));
      render(force);
    } catch {} finally {
      polling = false;
    }
  }

  async function show() {
    document.body.dataset.view = 'shortfilm';
    $('app-route').textContent = 'WORKSPACE / PHIM NGẮN 9:16';
    for (const item of document.querySelectorAll('aside nav > div')) {
      item.classList.toggle('selected', item === nav);
    }
    await refresh(true);
  }

  nav.onclick = show;
  nav.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); show(); } };

  $('sf-film-select').onchange = () => {
    const id = $('sf-film-select').value;
    if (id) runAction(() => window.studio.shortfilmSelect(id));
  };
  $('sf-new-film').onclick = () => runAction(() => window.studio.shortfilmCreate(readFormConfig()), 'Đã tạo dự án phim ngắn 9:16 mới.');
  $('sf-open-outputs').onclick = () => {
    if (state?.film?.id) runAction(() => window.studio.shortfilmOpenOutput({ filmId: state.film.id }));
  };
  $('sf-generate-bible-btn').onclick = () => runAction(() => window.studio.shortfilmGenerateBible({
    filmId: state?.film?.id || null,
    config: readFormConfig()
  }), 'Đã gửi lệnh lên kịch bản phim ngắn 9:16.');
  $('sf-toggle-import-bible-btn').onclick = () => {
    bibleImportOpen = !bibleImportOpen;
    render(true);
  };
  $('sf-generate-all-assets').onclick = () => {
    if (state?.film?.id) runAction(() => window.studio.shortfilmGenerateAssets({ filmId: state.film.id }));
  };
  $('sf-generate-all-scripts').onclick = () => {
    if (state?.film?.id) runAction(() => window.studio.shortfilmGenerateScripts({ filmId: state.film.id }));
  };
  $('sf-produce-all-episodes').onclick = () => {
    if (state?.film?.id) runAction(() => window.studio.shortfilmProduce({ filmId: state.film.id }));
  };
  $('sf-pause-btn').onclick = () => runAction(() => window.studio.shortfilmPause(), 'Đã gửi yêu cầu tạm dừng.');
  $('sf-retry-btn').onclick = () => {
    const film = state?.film;
    if (!film) return;
    if (film.stage === 'bible') {
      runAction(() => window.studio.shortfilmGenerateBible({ filmId: film.id, config: readFormConfig() }));
    } else if (film.stage === 'assets') {
      runAction(() => window.studio.shortfilmGenerateAssets({ filmId: film.id }));
    } else if (film.stage === 'merge-episodes' && selectedMergeIds.size >= 2) {
      runAction(() => window.studio.shortfilmMergeEpisodes({
        filmId: film.id,
        episodeIds: [...selectedMergeIds],
        title: mergeCustomTitle.trim()
      }));
    } else {
      const failedEp = film.episodes.find(e => e.status === 'error');
      runAction(() => window.studio.shortfilmProduce({ filmId: film.id, episodeId: failedEp?.id || null }));
    }
  };
  $('sf-log-filter').onchange = () => render(true);

  setInterval(() => {
    if (document.body.dataset.view === 'shortfilm' && !working) void refresh(false);
  }, 1200);
})();

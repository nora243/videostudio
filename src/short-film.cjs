const { randomUUID } = require('node:crypto');
const { validateAudio } = require('./production.cjs');

const FLOW_VOICES = ['Aoede', 'Charon', 'Orus', 'Autonoe', 'Fenrir', 'Kore', 'Puck', 'Zephyr'];
const MIN_EPISODE_SECONDS = 61;
const DEFAULT_EPISODE_SECONDS = 72;
const EPISODE_STAGES = ['script', 'videos', 'upscale', 'cleanup', 'merge'];

function cleanText(value, max = 5000) {
  return String(value ?? '').trim().slice(0, max);
}

function stripClothingPhrase(text) {
  return String(text || '')
    .replace(/,?\s*\bwearing\b[^,.]+/gi, '')
    .replace(/,\s*,+/g, ',')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[,\s]+|[,\s]+$/g, '')
    .trim();
}

function slugId(value, fallback) {
  const raw = String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  const candidate = raw && /^[a-z]/.test(raw) ? raw : `${fallback}_${raw || '1'}`;
  return candidate.slice(0, 36);
}

function extractJsonValue(raw) {
  const text = String(raw || '').trim();
  if (!text) throw new Error('Gemini chưa trả nội dung JSON.');
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text;
  try {
    return JSON.parse(candidate);
  } catch {}
  const objStart = candidate.indexOf('{');
  const objEnd = candidate.lastIndexOf('}');
  const arrStart = candidate.indexOf('[');
  const arrEnd = candidate.lastIndexOf(']');
  const slices = [];
  if (arrStart >= 0 && arrEnd > arrStart && (objStart < 0 || arrStart < objStart)) {
    slices.push(candidate.slice(arrStart, arrEnd + 1));
  }
  if (objStart >= 0 && objEnd > objStart) {
    slices.push(candidate.slice(objStart, objEnd + 1));
  }
  if (!slices.length) throw new Error('Không tìm thấy khối JSON hợp lệ trong phản hồi Gemini.');
  let lastError = null;
  for (const slice of slices) {
    try {
      return JSON.parse(slice);
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error('JSON từ Gemini bị lỗi cú pháp: ' + lastError.message);
}

function extractJsonObject(raw) {
  const parsed = extractJsonValue(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Không tìm thấy khối JSON hợp lệ trong phản hồi Gemini.');
  }
  return parsed;
}

function buildSeriesBiblePrompt(config = {}, marker = '') {
  const topicHint = cleanText(config.topicHint, 1000);
  const style = cleanText(config.style, 120) || 'Điện ảnh hiện đại, ánh sáng tự nhiên, quay dọc 9:16 sắc nét';
  const episodeCount = config.episodeCount && config.episodeCount !== 'auto'
    ? Math.max(1, Math.min(50, Number(config.episodeCount) || 4))
    : 'auto';
  const rawTarget = config.targetDurationSeconds;
  const isAutoTarget = !rawTarget || rawTarget === 'auto';
  const targetSec = isAutoTarget ? null : Math.max(64, Math.min(360, Number(rawTarget) || DEFAULT_EPISODE_SECONDS));
  const estScenes = targetSec ? Math.max(6, Math.ceil(targetSec / 10)) : null;

  return [
    'Bạn là đạo diễn kiêm biên kịch phim ngắn dọc 9:16 (TikTok / Reels / YouTube Shorts) tại Việt Nam.',
    topicHint
      ? `YÊU CẦU CHỦ ĐỀ: Kết hợp xu hướng đang hot hiện nay với định hướng chủ đề sau: "${topicHint}".`
      : 'NHIỆM VỤ 1 — TỔNG HỢP CHỦ ĐỀ HOT: Tự phân tích các mô-típ phim ngắn dọc 9:16 đang viral, giữ chân người xem cao nhất hiện nay tại Việt Nam (twist bất ngờ, xung đột gia đình/tình cảm/công sở/đời thường gần gũi, mở đầu 2 giây gây tò mò mạnh, kết tập có điểm móc) và chọn 1 chủ đề xuất sắc nhất để phát triển thành series phim ngắn trọn vẹn.',
    `NHIỆM VỤ 2 — VIẾT KỊCH BẢN TỔNG THỂ TRỌN VẸN TỪ ĐẦU ĐẾN KẾT THÚC: Chia sẵn thành ${episodeCount === 'auto' ? '3 đến 5 tập (tự chọn số tập hợp lý nhất để kể trọn câu chuyện có mở đầu, cao trào và cái kết thỏa mãn)' : `đúng ${episodeCount} tập (tối đa 50 tập; nếu nhiều tập hãy viết summaryVi súc tích 1–2 câu mỗi tập để xuất trọn vẹn toàn bộ ${episodeCount} tập trong 1 JSON hợp lệ)`}.`,
    targetSec
      ? `THỜI LƯỢNG MỖI TẬP: Bắt buộc mỗi tập dài HƠN 1 PHÚT (khoảng ${targetSec} giây trở lên; AI tự quyết định số phân cảnh và thời lượng từng cảnh phù hợp để thoại đầy đủ, dẫn dắt rõ ràng).`
      : 'THỜI LƯỢNG MỖI TẬP: Bắt buộc mỗi tập dài HƠN 1 PHÚT (> 60 giây). Hãy để AI tự quyết định số lượng phân cảnh và thời lượng phù hợp cho từng tập tùy theo độ dày tình huống và hội thoại dẫn dắt.',
    `PHONG CÁCH HÌNH ẢNH: ${style}. Tỷ lệ khung hình 9:16.`,
    'NHÂN VẬT & BỐI CẢNH ĐỂ TẠO ẢNH THAM CHIẾU:',
    '- Liệt kê 2 đến 5 nhân vật chính/phụ xuất hiện xuyên suốt. Mỗi nhân vật có mã `id` tiếng Anh không dấu duy nhất, mô tả nhận diện khuôn mặt cực kỳ rõ (`faceIdentityEn`: độ tuổi, dáng mặt, mắt, mũi, miệng, màu da, nét đặc trưng) để GIỮ NHẤT QUÁN KHUÔN MẶT từ đầu tới cuối phim; còn trang phục và kiểu tóc có thể thay đổi linh hoạt theo từng tập/tình huống.',
    `- Chọn giọng Flow phù hợp cho từng nhân vật từ danh sách: ${FLOW_VOICES.join(', ')}.`,
    '- Liệt kê 2 đến 5 bối cảnh chính (`settings`). Mỗi bối cảnh có mô tả kiến trúc, không gian, ánh sáng bằng tiếng Anh (`settingDescriptionEn`, `lightingMoodEn`) và `imagePromptEn` (chụp không gian TRỐNG KHÔNG CÓ NGƯỜI, tỷ lệ 9:16, không chữ).',
    '- Với mỗi nhân vật, viết `imagePromptEn` bằng tiếng Anh để tạo 1 ảnh chân dung CẬN MẶT CHỈ TỪ CỔ TRỞ LÊN (tỷ lệ vuông 1:1 tight head-and-neck close-up headshot, cắt sát ngay phần cổ, KHÔNG lấy vai/ngực/áo/trang sức hay phụ kiện trang phục) để Flow chỉ khóa khuôn mặt mà không bị dính trang phục cố định từ ảnh tham chiếu; nền trung tính gọn sạch, ánh sáng tự nhiên rõ nét, không chữ/watermark/chia ô.',
    'CHỈ TRẢ VỀ DUY NHẤT 1 KHỐI JSON HỢP LỆ theo đúng cấu trúc sau (không giải thích ngoài JSON):',
    JSON.stringify({
      trendAnalysis: 'Phân tích ngắn gọn vì sao chủ đề này đang hot và dễ viral trên nền tảng video ngắn 9:16.',
      title: 'Tên series phim ngắn hấp dẫn',
      genre: 'Thể loại phim',
      style,
      logline: 'Tóm tắt 1-2 câu gây tò mò',
      fullStoryArc: 'Tóm tắt trọn vẹn diễn biến phim từ mở đầu, bước ngoặt, cao trào đến cái kết hoàn chỉnh.',
      characters: [
        {
          id: 'linh',
          name: 'Linh',
          role: 'Nữ chính',
          gender: 'female',
          region: 'south',
          voiceDescription: 'Giọng nữ trẻ 24 tuổi, ấm áp, tự nhiên, giàu cảm xúc',
          flowVoice: 'Aoede',
          faceIdentityEn: '24-year-old Vietnamese woman, oval face, warm dark almond eyes, natural eyebrows, small straight nose, soft lips, fair natural skin tone, subtle dimple when smiling',
          defaultOutfitEn: 'casual beige knit cardigan over white top, simple silver earrings',
          imagePromptEn: 'Photorealistic 1:1 tight head-and-neck close-up headshot from the neck up of a 24-year-old Vietnamese woman, oval face, warm dark almond eyes, natural eyebrows, small straight nose, soft lips, fair natural skin, subtle gentle expression, head and neck filling frame, cropped at base of neck, no shoulders, no chest, no visible clothing, soft natural daylight, plain softly blurred neutral studio background, sharp focus on face, 85mm lens, no text, no watermark, single person'
        }
      ],
      settings: [
        {
          id: 'quan_ca_phe',
          name: 'Quán cà phê góc phố',
          descriptionVi: 'Quán cà phê nhỏ ấm cúng ở Sài Gòn với bàn gỗ và cửa kính nhìn ra phố',
          settingDescriptionEn: 'Cozy neighborhood Vietnamese cafe interior with warm wooden tables, large glass window facing a leafy street, espresso counter in background, soft warm hanging lamps',
          lightingMoodEn: 'Warm late-afternoon golden sunlight streaming through glass windows',
          imagePromptEn: 'Photorealistic 9:16 vertical cinematic establishing shot of an empty cozy neighborhood Vietnamese cafe interior, warm wooden tables, large glass window facing a leafy street, warm golden late-afternoon sunlight, empty room with no people, no text, no readable signs, no watermark'
        }
      ],
      episodes: [
        {
          episodeNumber: 1,
          title: 'Tập 1: Tiêu đề gây tò mò',
          summaryVi: 'Tóm tắt chi tiết diễn biến tập 1, cao trào và điểm kết tập.',
          cliffhangerVi: 'Điểm móc cuối tập khiến người xem muốn xem tiếp tập 2.',
          targetDurationSeconds: targetSec || 90,
          estimatedScenes: estScenes || 9,
          characterIds: ['linh'],
          settingIds: ['quan_ca_phe'],
          outfitNotesVi: 'Linh mặc áo khoác mỏng màu be, tóc thả tự nhiên.'
        }
      ]
    }),
    marker ? `Request marker: ${marker}` : ''
  ].filter(Boolean).join('\n\n');
}

function parseSeriesBible(raw, config = {}) {
  const data = extractJsonObject(raw);
  const title = cleanText(data.title, 200);
  if (!title) throw new Error('Kịch bản tổng thể thiếu tên phim (title).');

  const rawChars = Array.isArray(data.characters) ? data.characters : [];
  if (!rawChars.length) throw new Error('Kịch bản tổng thể cần ít nhất 1 nhân vật.');
  const usedCharIds = new Set();
  const characters = rawChars.slice(0, 8).map((c, idx) => {
    let id = slugId(c.id || c.name, `char${idx + 1}`);
    while (usedCharIds.has(id)) id = `${id}_${idx + 1}`;
    usedCharIds.add(id);
    const name = cleanText(c.name, 100) || `Nhân vật ${idx + 1}`;
    const faceIdentityEn = cleanText(c.faceIdentityEn || c.appearanceEn, 1500) || `${name}, realistic Vietnamese adult with consistent recognizable facial features`;
    const defaultOutfitEn = cleanText(c.defaultOutfitEn || c.outfitEn, 800) || 'neat everyday modern clothing';
    const flowVoice = FLOW_VOICES.includes(c.flowVoice) ? c.flowVoice : FLOW_VOICES[idx % FLOW_VOICES.length];
    return {
      id,
      name,
      role: cleanText(c.role, 80) || 'Nhân vật',
      gender: ['female', 'male', 'other'].includes(c.gender) ? c.gender : 'female',
      region: ['north', 'central', 'south'].includes(c.region) ? c.region : 'south',
      voiceDescription: cleanText(c.voiceDescription, 1000) || 'Giọng tiếng Việt tự nhiên, rõ ràng, truyền cảm.',
      flowVoice,
      faceIdentityEn,
      defaultOutfitEn,
      imagePromptEn: cleanText(c.imagePromptEn, 2500) || `Photorealistic 1:1 tight head-and-neck close-up headshot from the neck up of ${faceIdentityEn}, cropped strictly at the base of the neck, no shoulders, no torso, no visible clothing, soft natural lighting, sharp focus on face, plain neutral background, single person, no text, no watermark`,
      asset: { status: 'pending', file: null, watermarkRemoved: false, error: null }
    };
  });

  const rawSettings = Array.isArray(data.settings) ? data.settings : [];
  if (!rawSettings.length) throw new Error('Kịch bản tổng thể cần ít nhất 1 bối cảnh.');
  const usedSettingIds = new Set();
  const settings = rawSettings.slice(0, 8).map((s, idx) => {
    let id = slugId(s.id || s.name, `set${idx + 1}`);
    while (usedSettingIds.has(id)) id = `${id}_${idx + 1}`;
    usedSettingIds.add(id);
    const name = cleanText(s.name, 120) || `Bối cảnh ${idx + 1}`;
    const settingDescriptionEn = cleanText(s.settingDescriptionEn || s.descriptionEn, 1500) || `${name}, realistic cinematic Vietnamese location`;
    const lightingMoodEn = cleanText(s.lightingMoodEn, 500) || 'natural cinematic lighting';
    return {
      id,
      name,
      descriptionVi: cleanText(s.descriptionVi, 1000) || name,
      settingDescriptionEn,
      lightingMoodEn,
      imagePromptEn: cleanText(s.imagePromptEn, 2500) || `Photorealistic 9:16 vertical cinematic establishing shot of an empty ${settingDescriptionEn}, ${lightingMoodEn}, no people, no text, no readable signs, no watermark`,
      asset: { status: 'pending', file: null, watermarkRemoved: false, error: null }
    };
  });

  const rawEpisodes = Array.isArray(data.episodes) ? data.episodes : [];
  if (!rawEpisodes.length) throw new Error('Kịch bản tổng thể cần ít nhất 1 tập phim.');
  const charIdSet = new Set(characters.map(c => c.id));
  const settingIdSet = new Set(settings.map(s => s.id));

  const episodes = rawEpisodes.slice(0, 50).map((ep, idx) => {
    const rawTarget = Number(ep.targetDurationSeconds) || (config.targetDurationSeconds && config.targetDurationSeconds !== 'auto' ? Number(config.targetDurationSeconds) : 0);
    const targetDurationSeconds = rawTarget ? Math.max(64, Math.min(360, Math.round(rawTarget))) : null;
    const estimatedScenes = Number(ep.estimatedScenes) ? Math.max(5, Math.min(40, Math.round(Number(ep.estimatedScenes)))) : null;
    const epCharIds = (Array.isArray(ep.characterIds) ? ep.characterIds : [])
      .map(id => slugId(id, 'char'))
      .filter(id => charIdSet.has(id));
    const epSettingIds = (Array.isArray(ep.settingIds) ? ep.settingIds : [])
      .map(id => slugId(id, 'set'))
      .filter(id => settingIdSet.has(id));
    return {
      id: `ep-${String(idx + 1).padStart(2, '0')}`,
      episodeNumber: idx + 1,
      title: cleanText(ep.title, 200) || `Tập ${idx + 1}`,
      summaryVi: cleanText(ep.summaryVi || ep.summary, 3000) || `Nội dung tập ${idx + 1}`,
      cliffhangerVi: cleanText(ep.cliffhangerVi, 1000),
      targetDurationSeconds,
      estimatedScenes,
      characterIds: epCharIds.length ? epCharIds : characters.map(c => c.id),
      settingIds: epSettingIds.length ? epSettingIds : settings.map(s => s.id),
      outfitNotesVi: cleanText(ep.outfitNotesVi, 1000),
      status: 'pending',
      stage: 'script',
      done: [],
      detail: '',
      error: null,
      storyboard: null,
      output: null,
      scenesProgress: [],
      spent: 0
    };
  });

  return {
    trendAnalysis: cleanText(data.trendAnalysis, 3000),
    title,
    genre: cleanText(data.genre, 120) || 'Phim ngắn tâm lý / đời thường',
    style: cleanText(data.style || config.style, 200) || 'Điện ảnh hiện đại 9:16',
    logline: cleanText(data.logline, 1500),
    fullStoryArc: cleanText(data.fullStoryArc, 6000),
    ratio: '9:16',
    characters,
    settings,
    episodes
  };
}

function buildCharacterImagePrompt(character, film) {
  const faceNotes = stripClothingPhrase(character.imagePromptEn);
  return [
    'Generate ONE single photorealistic square 1:1 tight head-and-neck close-up headshot from the neck up ONLY (NOT a collage, NOT split-screen, NO shoulders, NO chest, NO torso, NO clothing, NO garments, NO collar, NO jewelry, NO text, NO labels, NO watermarks).',
    `Film style: ${film.style || 'Modern cinematic realism'}.`,
    `Character facial identity (MUST be clear and recognizable): ${character.faceIdentityEn}.`,
    faceNotes,
    'Composition: Square 1:1 tight close-up headshot cropped strictly at the base of the neck so the head and face fill 75-80% of the frame from chin to crown, clear unobstructed front/three-quarter view of the face, natural even lighting, sharp facial details, plain softly blurred neutral background. Do NOT include shoulders, chest, torso, or any clothing. Single person only. No text, no letters, no watermark.'
  ].filter(Boolean).join('\n');
}

function buildSettingImagePrompt(setting, film) {
  return [
    'Generate ONE single photorealistic vertical 9:16 location/setting reference image (NO people, NO characters, NO text, NO readable signs, NO watermarks).',
    `Film style: ${film.style || 'Modern cinematic realism'}.`,
    `Location: ${setting.settingDescriptionEn}.`,
    `Lighting & mood: ${setting.lightingMoodEn}.`,
    setting.imagePromptEn,
    'Composition: Vertical 9:16 cinematic wide/medium establishing shot of the empty environment with consistent spatial layout and architectural details. Completely empty of people. Unlettered signs and surfaces. No text, no watermark.'
  ].filter(Boolean).join('\n');
}

function buildEpisodeScriptPrompt(film, episode, previousEpisodes = [], marker = '') {
  const isOmni11 = film.config?.model === 'Omni 1.1 Flash';
  const hasExplicitTarget = film.config?.targetDurationSeconds && film.config.targetDurationSeconds !== 'auto' && Number.isFinite(Number(episode.targetDurationSeconds));
  const targetHint = hasExplicitTarget
    ? ` (tham khảo mục tiêu ~${Math.max(64, Number(episode.targetDurationSeconds))} giây, có thể dài hơn nếu tình huống và hội thoại cần đất diễn)`
    : '';
  const durationRule = isOmni11
    ? `TỰ DO QUYẾT ĐỊNH SỐ CẢNH & THỜI LƯỢNG: Tổng thời lượng tập PHẢI LỚN HƠN 60 GIÂY${targetHint}. AI tự do quyết định số lượng phân cảnh (ví dụ 8–24 cảnh, tối đa 40 cảnh) và chọn thời lượng từng cảnh trong {4, 6, 8, 10} giây theo đúng nhịp câu chuyện. Ưu tiên cảnh 8–10 giây cho các đoạn hội thoại dẫn dắt/tranh luận có 2–3 lượt đối đáp tự nhiên trong cùng 1 cảnh; chỉ dùng cảnh 4–6 giây cho cú sốc, phản ứng cận mặt hoặc cliffhanger.`
    : `TỰ DO QUYẾT ĐỊNH SỐ CẢNH & THỜI LƯỢNG: Tổng thời lượng tập PHẢI LỚN HƠN 60 GIÂY${targetHint} (có thể 75s, 95s, 120s, 150s+ tùy độ dày tình huống — KHÔNG ép cứng số cảnh hay bắt mọi cảnh đều 8s). AI tự do quyết định số lượng phân cảnh (ví dụ 6–25 cảnh, tối đa 40 cảnh) và thời lượng từng cảnh từ 3 đến 15 giây:\n- Dùng cảnh DÀI 10–15 giây cho các phân đoạn hội thoại cốt lõi, giải thích ngọn ngành, tranh luận tay đôi hoặc giằng xé tâm lý để nhân vật nói đủ ý, đối đáp 2–4 lượt qua lại liền mạch trong CÙNG 1 cảnh.\n- Chỉ dùng cảnh NGẮN 4–7 giây có chủ đích cho hook mở đầu, cận mặt phản ứng, cận macro bằng chứng hoặc cú cắt cliffhanger.`;

  const charList = film.characters.map(c => ({
    id: c.id,
    name: c.name,
    role: c.role,
    gender: c.gender,
    region: c.region,
    voiceDescription: c.voiceDescription
  }));
  const settingList = film.settings.map(s => ({
    id: s.id,
    name: s.name,
    descriptionVi: s.descriptionVi,
    settingDescriptionEn: s.settingDescriptionEn,
    lightingMoodEn: s.lightingMoodEn
  }));
  const prevEp = previousEpisodes.at(-1);
  const lastScene = prevEp?.storyboard?.scenes?.at(-1);
  const recap = previousEpisodes.length
    ? previousEpisodes.slice(-3).map(e => `- Tập ${e.episodeNumber} (${e.title}): ${e.summaryVi}${e.cliffhangerVi ? ' | Kết tập: ' + e.cliffhangerVi : ''}`).join('\n')
      + (lastScene ? `\n- CẢNH CUỐI TẬP TRƯỚC (Tập ${prevEp.episodeNumber}, cảnh ${lastScene.id}): ${lastScene.description_vi}` : '')
    : 'Đây là tập mở đầu của series.';

  return [
    `Bạn là đạo diễn và biên kịch phim ngắn dọc 9:16 (micro-drama) xuất sắc về tâm lý nhân vật, lời thoại tự nhiên giàu cảm xúc và nghệ thuật dẫn dắt người xem. Hãy viết kịch bản phân cảnh chi tiết cho Tập ${episode.episodeNumber}/${film.episodes.length}: "${episode.title}" thuộc series "${film.title}".`,
    `THÔNG TIN PHIM:\n- Thể loại: ${film.genre}\n- Phong cách hình ảnh: ${film.style}\n- Đường dây câu chuyện: ${film.fullStoryArc}`,
    `LIÊN KẾT TỪ TẬP TRƯỚC:\n${recap}`,
    `NỘI DUNG TẬP ${episode.episodeNumber}:\n- Tóm tắt: ${episode.summaryVi}\n- Điểm kết tập (Cliffhanger): ${episode.cliffhangerVi || 'Cắt đột ngột đúng đỉnh xung đột'}\n- Trang phục & kiểu tóc tập này: ${episode.outfitNotesVi || 'Linh động theo bối cảnh và diễn biến.'}`,
    `QUYỀN TỰ QUYẾT NHỊP PHIM & THỜI LƯỢNG:\n${durationRule}`,
    `NGHỆ THUẬT VIẾT THOẠI TỰ NHIÊN & DẪN DẮT KỊCH BẢN (TRỌNG TÂM SỐ 1):\n- MỤC TIÊU CỐT LÕI: Người xem chỉ nhìn và nghe tập phim này phải HIỂU RÕ NGỌN NGÀNH tình huống đang xảy ra, nguyên nhân – hệ quả, ai đang chịu oan ức hoặc toan tính gì, và ĐỒNG CẢM được với nhân vật — tuyệt đối KHÔNG để các cảnh 8s rời rạc, cụt lủn khiến người xem không hiểu chuyện gì vừa xảy ra.\n- ĐỐI ĐÁP NHIỀU LƯỢT TRONG MỘT CẢNH (không cắt vụn): Ở các cảnh 10–15 giây, hãy viết 2–4 câu thoại qua lại tự nhiên giữa các nhân vật (có hành động xen giữa các câu thoại như đặt tách trà, rút hồ sơ, quay mặt đi, ngập ngừng lấy hơi) để cuộc nói chuyện có đầu có đuôi, có sự lắng nghe và phản biện trực tiếp vào câu vừa nói.\n- TIẾNG VIỆT ĐỜI THƯỜNG, CÓ HỒN: Xưng hô đúng vai vế (*mẹ – con*, *anh – em*, *chị dâu – em chồng*, *cô – tôi*); dùng từ nối, tiểu từ tự nhiên (*chứ, mà, kìa, thật ra, thế mà, sao lại, làm gì có chuyện...*); câu có nhịp thở, chỗ nhấn, chỗ ngắt. CẤM viết thoại khô cứng như đọc bản tóm tắt hay thuyết minh lại nội dung.\n- KHỚP THỜI LƯỢNG CẢNH: Cảnh 12–15s: ~28–48 từ tiếng Việt chia 2–4 lượt đối đáp tự nhiên; cảnh 8–10s: ~18–30 từ; cảnh 5–7s: ~10–18 từ. Có thể dùng \`voiceover_vi\` ngắn (lời tự sự nội tâm của nhân vật chính) khi chuyển cảnh hoặc hé lộ suy nghĩ thật nếu giúp dẫn dắt cảm xúc tốt hơn.\n- LIÊN KẾT TRƯỜNG ĐOẠN LIỀN MẠCH: Gom các cảnh cùng bối cảnh thành 2–3 trường đoạn hoàn chỉnh. Cảnh sau trong cùng trường đoạn PHẢI nối trực tiếp từ câu nói cuối, ánh mắt, tư thế và đạo cụ của cảnh trước (liên kết nhân quả: lời công kích/câu hỏi ở cảnh N → phản ứng tâm lý và câu đáp trực tiếp ở cảnh N+1).`,
    `CẤU TRÚC KỊCH TÍNH 5 NHỊP (gán đúng trường \`beat\` cho từng cảnh):\n1. \`hook\` (Cảnh 1): Mở đầu trực diện vào tình huống gây tò mò/xung đột rõ ràng — vừa có hành động thị giác vừa có lời thoại hoặc lời tự sự kéo người xem vào ngay câu chuyện.\n2. \`escalation\` (Nhóm cảnh đẩy nhịp): Xung đột và áp lực leo thang qua các màn đối đáp nhiều lượt sắc bén, phơi bày rõ hoàn cảnh và động cơ từng bên.\n3. \`turn\` (Nhóm cảnh bước ngoặt): Hé lộ chứng cứ, bí mật hoặc hành động bất ngờ làm xoay chuyển thế trận (kèm cận cảnh đạo cụ/biểu cảm nếu cần).\n4. \`climax\` (Nhóm cảnh cao trào): Cuộc đối đầu hoặc lật mặt bùng nổ cảm xúc nhất tập — tương phản ánh sáng mạnh, thoại dồn lực hoặc im lặng nghẹt thở trước cú chốt.\n5. \`cliffhanger\` (Cảnh chốt cuối): Cú đảo chiều quyền lực hoặc câu thoại/ánh mắt gây ám ảnh khiến người xem muốn xem ngay tập tiếp theo.`,
    `DANH SÁCH NHÂN VẬT (chỉ giữ đúng \`id\`):\n${JSON.stringify(charList)}`,
    `DANH SÁCH BỐI CẢNH (chỉ giữ đúng \`id\`):\n${JSON.stringify(settingList)}`,
    `QUY TẮC QUAY DỰNG ĐIỆN ẢNH 9:16 & PROMPT FLOW:\n- Khung hình dọc 9:16 ưu tiên **1–2 nhân vật/cảnh** (\`characterIds.length <= 2\`) để cận mặt rõ biểu cảm; chỉ dùng 3 nhân vật khi thật sự cần thiết.\n- Trong \`video_prompt_en\`: viết văn phong đạo diễn điện ảnh tiếng Anh **cô đọng, giàu hình ảnh (80–145 từ/cảnh)**. KHÔNG dùng đề mục máy móc ("CHARACTER CONSISTENCY:", "STRICT ANATOMICAL...", "ABSOLUTE NEGATIVE CONSTRAINTS:") và KHÔNG chép lại mô tả khuôn mặt dài dòng (vì ảnh chân dung nhân vật đã đính kèm lên Flow).\n- Mỗi \`video_prompt_en\` nêu rõ: cỡ cảnh & tiêu cự (\`85mm tight close-up\`, \`50mm OTS\`, \`35mm low-angle\`, \`100mm macro insert\`, \`shallow f/1.8\`), chuyển động máy đa dạng theo cảm xúc (CẤM lặp "slow push-in" liên tiếp), ánh sáng có tương phản (warm key vs cool shadow, rim light), trang phục/kiểu tóc cụ thể của cảnh, và nhịp hành động theo giây khớp đúng các lượt thoại (ví dụ \`0-4s\`, \`4-8s\`, \`8-12s\`).\n- ÂM THANH: \`audio.ambience\` và \`audio.music\` viết bằng **tiếng Anh** điện ảnh tiến triển theo cao trào tập. Mỗi câu thoại trong \`audio.dialogue\` có \`{ speaker, delivery, text }\` với \`delivery\` là sắc thái diễn xuất tiếng Anh. \`mode: "native"\`, khẩu hình khớp thoại, người không nói ngậm miệng, không chữ/phụ đề/logo trên hình.`,
    'CHỈ TRẢ VỀ DUY NHẤT 1 KHỐI JSON HỢP LỆ theo mẫu minh họa (1 cảnh đối đáp 12 giây nhiều lượt tự nhiên):',
    JSON.stringify({
      title: episode.title,
      summary: episode.summaryVi,
      scenes: [
        {
          id: 1,
          beat: 'escalation',
          duration_seconds: 12,
          shotType: '50mm Over-the-Shoulder Two-Shot',
          cameraMove: 'Subtle handheld drift shifting focus from foreground shoulder to intense face',
          characterIds: [film.characters[0].id, film.characters[Math.min(1, film.characters.length - 1)].id],
          settingId: film.settings[0].id,
          outfitHairNote: 'Mô tả ngắn trang phục & kiểu tóc cảnh này',
          description_vi: 'Mô tả mạch diễn biến tâm lý, hành động và đối đáp dẫn dắt tình huống bằng tiếng Việt',
          voiceover_vi: '',
          video_prompt_en: '9:16 vertical cinematic 50mm over-the-shoulder medium close-up, shallow f/1.8 bokeh. Warm tungsten chandelier light meets cool window shadows in the villa living room; Vy wears a cream linen blouse with hair pinned low across from Minh in a dark charcoal suit. 0-4s: Minh steps closer, his voice tight as he asks why she stayed silent in front of his mother. 4-8s: Camera shifts weight softly onto Vy\'s steady eyes as she sets the teacup down without flinching and replies calmly. 8-12s: Minh freezes mid-breath, guilt flickering across his jaw while Vy holds his gaze. 35mm film texture.',
          negative_prompt_en: 'identity swap, face distortion, extra limbs, text, subtitles, logos, watermarks',
          audio: {
            mode: 'native',
            narrator: '',
            dialogue: [
              { speaker: film.characters[Math.min(1, film.characters.length - 1)].id, delivery: 'frustrated yet conflicted', text: 'Sao lúc nãy mẹ nói nặng lời như vậy mà em vẫn im lặng chịu đựng hả Vy?' },
              { speaker: film.characters[0].id, delivery: 'calm steady warmth hiding resolve', text: 'Em không muốn anh kẹt giữa mẹ và em đâu, chuyện này cứ để em tự lo được mà.' }
            ],
            ambience: 'Quiet living room clock ticking, soft ceramic cup placed on marble table.',
            music: 'Warm melancholic piano notes over subtle low cello tension.'
          }
        }
      ]
    }),
    marker ? `Request marker: ${marker}` : ''
  ].filter(Boolean).join('\n\n');
}

function buildEpisodeSpeakers(film) {
  return (film.characters || []).map(c => ({
    id: c.id,
    name: c.name,
    gender: c.gender || 'female',
    region: c.region || 'south',
    description: c.voiceDescription || 'Giọng tiếng Việt tự nhiên.',
    flowVoice: c.flowVoice || 'Aoede',
    ...(c.asset?.file ? { imagePath: c.asset.file } : {})
  }));
}

function parseEpisodeStoryboard(raw, film, episode) {
  const parsed = extractJsonValue(raw);
  const data = Array.isArray(parsed) ? { scenes: parsed } : parsed;
  if (!data || typeof data !== 'object') {
    throw new Error('Không tìm thấy khối JSON hợp lệ trong phản hồi Gemini.');
  }
  const rawScenes = Array.isArray(data.scenes) ? data.scenes : [];
  if (rawScenes.length < 5 || rawScenes.length > 40) {
    throw new Error(`Tập ${episode.episodeNumber} có ${rawScenes.length} cảnh (yêu cầu từ 5 đến 40 cảnh và tổng thời lượng > 60 giây).`);
  }
  const speakers = buildEpisodeSpeakers(film);
  const charIds = new Set(film.characters.map(c => c.id));
  const settingIds = new Set(film.settings.map(s => s.id));

  let totalDuration = 0;
  const isOmni11 = film.config?.model === 'Omni 1.1 Flash';
  const validBeats = new Set(['hook', 'escalation', 'turn', 'climax', 'cliffhanger']);
  const scenes = rawScenes.map((scene, index) => {
    const duration = Number(scene.duration_seconds);
    if (isOmni11) {
      if (![4, 6, 8, 10].includes(duration)) {
        throw new Error(`Cảnh ${index + 1} có thời lượng không hợp lệ cho Omni 1.1 Flash (${scene.duration_seconds}s).`);
      }
    } else if (!Number.isFinite(duration) || duration < 3 || duration > 15 || Math.round(duration) !== duration) {
      throw new Error(`Cảnh ${index + 1} có thời lượng không hợp lệ (${scene.duration_seconds}s).`);
    }
    totalDuration += duration;
    const videoPrompt = cleanText(scene.video_prompt_en, 8000);
    if (!videoPrompt) throw new Error(`Cảnh ${index + 1} thiếu video_prompt_en.`);

    const sceneCharIds = (Array.isArray(scene.characterIds) ? scene.characterIds : [])
      .map(id => slugId(id, 'char'))
      .filter(id => charIds.has(id));
    const settingId = scene.settingId && settingIds.has(slugId(scene.settingId, 'set'))
      ? slugId(scene.settingId, 'set')
      : (episode.settingIds?.[0] || film.settings[0]?.id || null);

    const rawAudio = scene.audio || {};
    const dialogue = Array.isArray(rawAudio.dialogue)
      ? rawAudio.dialogue
        .filter(d => d && cleanText(d.text, 3000))
        .map(d => {
          const spId = slugId(d.speaker, 'char');
          const delivery = cleanText(d.delivery || d.emotion, 120);
          return {
            speaker: charIds.has(spId) ? spId : speakers[0].id,
            text: cleanText(d.text, 3000),
            ...(delivery ? { delivery } : {})
          };
        })
      : [];
    const voiceover = cleanText(scene.voiceover_vi, 2000);
    let narrator = cleanText(rawAudio.narrator, 40);
    if (voiceover && (!narrator || !charIds.has(narrator))) narrator = speakers[0].id;

    // Ensure every speaking character is included in sceneCharIds so their portrait is attached.
    const mergedCharIds = [...new Set([...sceneCharIds, ...dialogue.map(d => d.speaker)])];
    const audio = validateAudio({
      mode: rawAudio.mode === 'external' ? 'external' : 'native',
      narrator,
      dialogue,
      ambience: cleanText(rawAudio.ambience, 1000) || 'Subtle realistic room tone.',
      music: cleanText(rawAudio.music, 1000) || 'Minimal cinematic underscore.',
      speakers,
      voiceStrategy: 'text'
    });

    const beatRaw = cleanText(scene.beat, 40).toLowerCase();
    return {
      id: index + 1,
      duration_seconds: duration,
      ...(validBeats.has(beatRaw) ? { beat: beatRaw } : {}),
      ...(cleanText(scene.shotType, 120) ? { shotType: cleanText(scene.shotType, 120) } : {}),
      ...(cleanText(scene.cameraMove, 180) ? { cameraMove: cleanText(scene.cameraMove, 180) } : {}),
      characterIds: mergedCharIds,
      settingId,
      outfitHairNote: cleanText(scene.outfitHairNote, 500),
      description_vi: cleanText(scene.description_vi, 2000) || `Cảnh ${index + 1}`,
      voiceover_vi: voiceover,
      video_prompt_en: videoPrompt,
      negative_prompt_en: cleanText(scene.negative_prompt_en, 1500) || 'identity swap, face distortion, extra limbs, text, subtitles, logos, watermarks',
      audio,
      flexibleAppearance: true
    };
  });

  if (totalDuration < MIN_EPISODE_SECONDS) {
    throw new Error(`Tổng thời lượng tập ${episode.episodeNumber} mới đạt ${totalDuration} giây (yêu cầu > 60 giây). Hãy bấm Thử lại tạo kịch bản tập.`);
  }

  return {
    title: cleanText(data.title || episode.title, 200),
    summary: cleanText(data.summary || episode.summaryVi, 3000),
    totalDurationSeconds: totalDuration,
    scenes
  };
}

function createEmptyShortFilm(config = {}) {
  const now = new Date().toISOString();
  return {
    id: randomUUID(),
    createdAt: now,
    updatedAt: now,
    config: {
      topicHint: cleanText(config.topicHint, 1000),
      style: cleanText(config.style, 200) || 'Điện ảnh hiện đại, ánh sáng tự nhiên, quay dọc 9:16 sắc nét',
      episodeCount: config.episodeCount && config.episodeCount !== 'auto' ? Math.max(1, Math.min(50, Math.round(Number(config.episodeCount) || 4))) : 'auto',
      targetDurationSeconds: config.targetDurationSeconds && config.targetDurationSeconds !== 'auto'
        ? Math.max(64, Math.min(360, Math.round(Number(config.targetDurationSeconds) || DEFAULT_EPISODE_SECONDS)))
        : 'auto',
      model: ['Omni 1.1 Flash', 'Omni 1.2 Flash'].includes(config.model) ? config.model : 'Omni 1.2 Flash',
      resolution: '720p',
      ratio: '9:16'
    },
    status: 'draft',
    stage: 'bible',
    error: null,
    trendAnalysis: '',
    title: cleanText(config.title, 200) || 'Phim ngắn 9:16 mới',
    genre: '',
    style: cleanText(config.style, 200) || 'Điện ảnh hiện đại 9:16',
    logline: '',
    fullStoryArc: '',
    ratio: '9:16',
    characters: [],
    settings: [],
    episodes: [],
    events: []
  };
}

module.exports = {
  FLOW_VOICES,
  MIN_EPISODE_SECONDS,
  DEFAULT_EPISODE_SECONDS,
  EPISODE_STAGES,
  slugId,
  extractJsonObject,
  buildSeriesBiblePrompt,
  parseSeriesBible,
  buildCharacterImagePrompt,
  buildSettingImagePrompt,
  buildEpisodeScriptPrompt,
  buildEpisodeSpeakers,
  parseEpisodeStoryboard,
  createEmptyShortFilm
};

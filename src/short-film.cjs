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

const PLUSH_SILENT_STYLE = 'Gấu bông thật không lời thoại — ảnh thật chất liệu vải bông mềm mịn, kể chuyện bằng hành động';
const WARTIME_NOSTALGIA_STYLE = 'Hoài niệm thời kháng chiến (chống Pháp / chống Mỹ) — phim chân thực màu phim xưa ấm áp, góc máy tĩnh đơn giản, giàu biểu cảm và lời thoại sâu sắc';

function isPlushSilentStyle(styleOrFilm) {
  const raw = typeof styleOrFilm === 'string'
    ? styleOrFilm
    : (styleOrFilm?.config?.style || styleOrFilm?.style || '');
  const style = String(raw || '').trim();
  return style === PLUSH_SILENT_STYLE || /gấu bông.*(?:thật|không.*thoại)|plush.*silent/i.test(style);
}

function isWartimeNostalgiaStyle(styleOrFilm) {
  const raw = typeof styleOrFilm === 'string'
    ? styleOrFilm
    : (styleOrFilm?.config?.style || styleOrFilm?.style || '');
  const style = String(raw || '').trim();
  return style === WARTIME_NOSTALGIA_STYLE || /kháng chiến|chống pháp|chống m[ĩỹ]|hoài niệm.*chiến tranh|wartime.*nostalgia/i.test(style);
}

function buildSeriesBiblePrompt(config = {}, marker = '') {
  const topicHint = cleanText(config.topicHint, 1000);
  const style = cleanText(config.style, 200) || 'Điện ảnh hiện đại, ánh sáng tự nhiên, quay dọc 9:16 sắc nét';
  const plushSilent = isPlushSilentStyle(style);
  const wartimeNostalgia = !plushSilent && isWartimeNostalgiaStyle(style);
  const episodeCount = config.episodeCount && config.episodeCount !== 'auto'
    ? Math.max(1, Math.min(50, Number(config.episodeCount) || 4))
    : 'auto';
  const rawTarget = config.targetDurationSeconds;
  const isAutoTarget = !rawTarget || rawTarget === 'auto';
  const targetSec = isAutoTarget ? null : Math.max(64, Math.min(360, Number(rawTarget) || DEFAULT_EPISODE_SECONDS));
  const estScenes = targetSec ? Math.max(6, Math.ceil(targetSec / 10)) : null;

  if (wartimeNostalgia) {
    const wartimeTarget = targetSec || 150;
    const wartimeEstScenes = targetSec ? Math.max(10, Math.ceil(targetSec / 12)) : 13;
    return [
      'Bạn là đạo diễn kiêm biên kịch phim ngắn dọc 9:16 chuyên về PHIM HOÀI NIỆM THỜI KHÁNG CHIẾN CHỐNG PHÁP (1945–1954) / CHỐNG MỸ (1955–1975) CỦA VIỆT NAM, hướng tới khán giả thế hệ cũ (ông bà, cha mẹ, cô chú lớn tuổi từng đi qua ký ức thời chiến và người xem yêu hoài niệm lịch sử).',
      topicHint
        ? `YÊU CẦU CHỦ ĐỀ: Kết hợp những câu chuyện nhân văn chân thực thời kháng chiến Việt Nam với định hướng chủ đề sau: "${topicHint}". Tuyệt đối tránh cảnh bạo lực đẫm máu, bom nổ khốc liệt hay cận cảnh bắn giết; ưu tiên đời sống thường nhật, tình cảm gia đình, tình đồng đội và sự hy sinh thầm lặng để vừa sâu sắc vừa an toàn chính sách AI.`
        : 'NHIỆM VỤ 1 — CHỌN CÂU CHUYỆN HOÀI NIỆM SÂU LẮNG: Chọn 1 câu chuyện giàu tình người gắn với ký ức thời kháng chiến chống Pháp (1945–1954) hoặc chống Mỹ (1955–1975) tại Việt Nam (ví dụ: lá thư tay hậu phương – tiền tuyến, bữa cơm độn khoai sắn dưới ánh đèn dầu, buổi tiễn con hay tiễn chồng lên đường, tình làng nghĩa xóm che chở nhau dưới mái nhà tranh, kỷ vật chiếc khăn rằn/mũ tai bèo/đôi dép cao su, ngày trở về đoàn tụ). Tuyệt đối tránh cảnh bạo lực đẫm máu, bom nổ khốc liệt hay cận cảnh bắn giết; tập trung hoàn toàn vào tâm tình con người để thế hệ cũ xem là nhớ và đồng cảm.',
      `NHIỆM VỤ 2 — VIẾT KỊCH BẢN TỔNG THỂ TRỌN VẸN TỪ ĐẦU ĐẾN KẾT THÚC: Chia sẵn thành ${episodeCount === 'auto' ? '3 đến 5 tập (tự chọn số tập hợp lý nhất để kể trọn câu chuyện có mở đầu, cao trào và cái kết lắng đọng)' : `đúng ${episodeCount} tập (tối đa 50 tập; nếu nhiều tập hãy viết summaryVi súc tích 1–2 câu mỗi tập để xuất trọn vẹn toàn bộ ${episodeCount} tập trong 1 JSON hợp lệ)`}.`,
      targetSec
        ? `THỜI LƯỢNG MỖI TẬP: Bắt buộc mỗi tập dài khoảng ${targetSec} giây (2 đến 3 phút); các phân cảnh nhỏ do AI tự quyết định số lượng và thời lượng từng cảnh phù hợp để câu chuyện diễn ra chậm rãi, dễ nghe, dễ hiểu.`
        : 'THỜI LƯỢNG MỖI TẬP: Bắt buộc mỗi tập có thời lượng từ 2 ĐẾN 3 PHÚT (~120–180 giây); các phân cảnh nhỏ do AI tự quyết định số lượng (khoảng 10–20 cảnh) và thời lượng từng cảnh phù hợp để kể chuyện từ tốn, sâu lắng, dễ nghe và dễ hiểu.',
      `PHONG CÁCH HÌNH ẢNH & MỐC THỜI GIAN BẮT BUỘC: ${style}. Tỷ lệ khung hình 9:16. Mọi nhân vật, trang phục, kiểu tóc, đạo cụ và bối cảnh PHẢI gắn chặt mốc thời gian 1945–1954 (chống Pháp) hoặc 1955–1975 (chống Mỹ): gương mặt người Việt Nam mộc mạc đúng thời xưa (KHÔNG phẫu thuật thẩm mỹ, KHÔNG tóc nhuộm hiện đại, KHÔNG trang điểm hiện đại), trang phục chuẩn thời kỳ (áo bà ba nâu/đen sờn vai, khăn rằn, khăn mỏ quạ, quân phục bộ đội màu xanh lá úa hoặc kaki bạc màu, mũ tai bèo, mũ cối, dép cao su), tông màu phim nhựa 35mm xưa ấm áp hoài niệm, ánh sáng tự nhiên hoặc ánh đèn dầu dịu ấm. TUYỆT ĐỐI KHÔNG xuất hiện điện thoại, ghế nhựa, đèn LED, nhà cao tầng hay đồ vật hiện đại.`,
      'QUAY DỰNG GÓC MÁY ĐƠN GIẢN & TRỌNG TÂM DIỄN XUẤT: Toàn bộ series thiết kế theo hướng góc máy đơn giản, cố định trên chân máy hoặc chuyển động cực nhẹ (locked tripod / medium close-up) để AI tạo video ổn định không bị lỗi biến dạng mặt hay tay; ưu tiên bối cảnh tĩnh (ngồi bên bàn gỗ, chõng tre, hiên nhà tranh, bên ánh đèn dầu) để tập trung tối đa vào biểu cảm gương mặt, ánh mắt và lời thoại tiếng Việt chậm rãi, sâu sắc, dễ nghe, dễ hiểu.',
      'NHÂN VẬT & BỐI CẢNH THỜI KHÁNG CHIẾN ĐỂ TẠO ẢNH THAM CHIẾU:',
      '- Liệt kê 2 đến 5 nhân vật mang nét mộc mạc, chân thực của người Việt Nam thời 1945–1975. Mỗi nhân vật có mã `id` tiếng Anh không dấu duy nhất, mô tả nhận diện khuôn mặt tự nhiên đúng thời kỳ (`faceIdentityEn`: tuổi tác, nét khắc khổ hoặc hiền hậu tự nhiên, không son phấn hiện đại), trang phục chuẩn thời kháng chiến (`defaultOutfitEn`), và `voiceDescription` mô tả giọng tiếng Việt ấm áp, chậm rãi, truyền cảm, dễ nghe cho người lớn tuổi.',
      `- Chọn giọng Flow phù hợp từ danh sách: ${FLOW_VOICES.join(', ')}.`,
      '- Với mỗi nhân vật, viết `imagePromptEn` bằng tiếng Anh để tạo 1 ảnh chân dung TỪ ĐẦU ĐẾN NGANG HÔNG/ĐÙI (tỷ lệ vuông 1:1 medium three-quarter character portrait) thể hiện rõ CẢ KHUÔN MẶT, KIỂU TÓC VÀ TOÀN BỘ TRANG PHỤC CHUẨN THỜI KHÁNG CHIẾN 1945–1975 KHỚP VỚI `defaultOutfitEn` (áo bà ba nâu/đen, khăn rằn, quân phục bộ đội xanh úa, mũ/phụ kiện chuẩn thời kỳ), vẻ mộc mạc tự nhiên không trang điểm hiện đại, nền trung tính dịu, ánh sáng phim xưa ấm áp, không chữ/watermark — để AI giữ ĐỒNG NHẤT CẢ MẶT LẪN TRANG PHỤC XUYÊN SUỐT TẬP PHIM.',
      '- Liệt kê 2 đến 5 bối cảnh thời kháng chiến 1945–1975 (`settings`, ví dụ: hiên nhà tranh vách đất với chõng tre và đèn dầu, gian bếp củi xưa, bến đò quê có lũy tre, lán lá đơn sơ giữa rừng Trường Sơn…). Mỗi bối cảnh mô tả vật liệu, kiến trúc xưa và ánh sáng bằng tiếng Anh (`settingDescriptionEn`, `lightingMoodEn`) và `imagePromptEn` (chụp không gian TRỐNG KHÔNG CÓ NGƯỜI, tỷ lệ 9:16, tuyệt đối không có đồ vật hiện đại hay chữ/biển hiệu).',
      'CHỈ TRẢ VỀ DUY NHẤT 1 KHỐI JSON HỢP LỆ theo đúng cấu trúc sau (không giải thích ngoài JSON):',
      JSON.stringify({
        trendAnalysis: 'Phân tích ngắn vì sao câu chuyện hoài niệm thời kháng chiến với góc máy đơn giản, lời thoại sâu sắc chạm đúng cảm xúc khán giả thế hệ cũ.',
        title: 'Bức Thư Dưới Ánh Đèn Dầu',
        genre: 'Phim ngắn hoài niệm thời kháng chiến',
        style,
        logline: 'Giữa những năm kháng chiến gian khó, lá thư viết vội bên ánh đèn dầu trở thành sợi dây giữ trọn niềm tin ngày đoàn tụ.',
        fullStoryArc: 'Mở đầu ở mái nhà tranh hậu phương, người mẹ và người con trao gửi kỷ vật trước ngày lên đường; trải qua những tháng ngày chờ tin với lá thư tay và bữa cơm độn sắn, câu chuyện khép lại bằng ký ức sâu lắng và niềm tin ngày thống nhất.',
        characters: [
          {
            id: 'me_hoa',
            name: 'Mẹ Hoa',
            role: 'Người mẹ hậu phương tảo tần',
            gender: 'female',
            region: 'north',
            voiceDescription: 'Giọng nữ trung niên 52 tuổi miền Bắc, ấm áp, chậm rãi, nghẹn ngào đầy thương yêu, phát âm rõ ràng dễ nghe.',
            flowVoice: 'Aoede',
            faceIdentityEn: '52-year-old 1960s rural Vietnamese mother, natural weathered warm skin with honest smile lines, gentle deep-set dark eyes, unretouched authentic wartime-era face with zero modern makeup, calm loving expression',
            defaultOutfitEn: 'worn dark brown Vietnamese ba ba cotton shirt, faded black cloth scarf around head',
            imagePromptEn: 'Photorealistic 1:1 medium three-quarter character portrait from head to waist of a 52-year-old 1960s rural Vietnamese mother, natural weathered warm skin with fine lines, gentle expressive dark eyes, low tied hair, zero modern makeup, wearing a worn dark brown Vietnamese ba ba cotton shirt and a faded black cloth scarf, warm nostalgic 35mm film daylight, plain softly blurred warm neutral background, no text, no watermark, single person'
          },
          {
            id: 'anh_minh',
            name: 'Anh Minh',
            role: 'Chiến sĩ trẻ lên đường nhập ngũ',
            gender: 'male',
            region: 'north',
            voiceDescription: 'Giọng nam trẻ 22 tuổi trầm ấm, chân thành, điềm đạm, nói chậm rãi rõ chữ.',
            flowVoice: 'Charon',
            faceIdentityEn: '22-year-old 1960s Vietnamese young man, honest sun-tanned skin, earnest dark eyes, natural neat short black hair, unretouched authentic wartime-era face',
            defaultOutfitEn: 'faded olive-green Vietnamese Liberation Army cotton uniform, canvas strap satchel',
            imagePromptEn: 'Photorealistic 1:1 medium three-quarter character portrait from head to waist of a 22-year-old 1960s Vietnamese young man, sun-tanned natural skin, earnest dark eyes, simple short black hair, zero modern styling, wearing a faded olive-green Vietnamese Liberation Army cotton uniform with canvas strap satchel, warm nostalgic 35mm film daylight, plain neutral background, no text, no watermark, single person'
          }
        ],
        settings: [
          {
            id: 'hien_nha_tranh',
            name: 'Hiên nhà tranh ánh đèn dầu',
            descriptionVi: 'Hiên nhà tranh vách đất miền quê thời kháng chiến với chõng tre, ấm tích nước chè và ngọn đèn dầu ấm áp',
            settingDescriptionEn: 'Authentic 1960s rural Vietnamese thatched-roof clay-wall house veranda with weathered bamboo bed, worn wooden table, ceramic teapot, small glass kerosene oil lamp, wooden pillars and quiet bamboo courtyard outside, zero modern objects',
            lightingMoodEn: 'Warm nostalgic golden kerosene lamp glow and soft dusk twilight in 35mm vintage film tone',
            imagePromptEn: 'Photorealistic 9:16 vertical cinematic establishing shot of an empty authentic 1960s rural Vietnamese thatched-roof house veranda, bamboo cot, worn wooden table with ceramic teapot and glowing glass kerosene oil lamp, clay walls, quiet courtyard with bamboo trees at dusk, warm vintage 35mm film tones, zero modern objects, empty scene with no people, no text, no watermark'
          }
        ],
        episodes: [
          {
            episodeNumber: 1,
            title: 'Tập 1: Đêm trước ngày lên đường',
            summaryVi: 'Dưới ánh đèn dầu bên hiên nhà tranh, mẹ Hoa khâu lại chiếc áo cũ và dặn dò Minh trước sáng mai anh hành quân, cuộc trò chuyện mộc mạc chứa đầy tình mẫu tử.',
            cliffhangerVi: 'Minh lặng lẽ cất chiếc khăn rằn mẹ gói vào đáy ba lô rồi quay lại ôm mẹ lần cuối trước bình minh.',
            targetDurationSeconds: wartimeTarget,
            estimatedScenes: wartimeEstScenes,
            characterIds: ['me_hoa', 'anh_minh'],
            settingIds: ['hien_nha_tranh'],
            outfitNotesVi: 'Giữ đồng nhất đúng trang phục tham chiếu xuyên suốt tập: Mẹ Hoa mặc áo bà ba nâu sờn vai, tóc búi thấp; Minh mặc quân phục bộ đội màu xanh lá úa thời kháng chiến.'
          }
        ]
      }),
      marker ? `Request marker: ${marker}` : ''
    ].filter(Boolean).join('\n\n');
  }

  if (plushSilent) {
    const plushTarget = targetSec || 150;
    const plushEstScenes = estScenes || 15;
    return [
      'Bạn là đạo diễn kiêm biên kịch phim ngắn dọc 9:16 (TikTok / Facebook Reels / YouTube Shorts) chuyên về PHIM CÂM GẤU BÔNG THẬT KHÔNG LỜI THOẠI để phát triển kênh bán gấu bông thủ công (ví dụ kênh "Xưởng gấu bông").',
      topicHint
        ? `YÊU CẦU CHỦ ĐỀ: Kết hợp xu hướng video ngắn ấm áp/hài hước/chữa lành đang thu hút khách hàng yêu thích gấu bông với định hướng chủ đề sau: "${topicHint}".`
        : 'NHIỆM VỤ 1 — TỔNG HỢP CHỦ ĐỀ HOT VỀ GẤU BÔNG: Chọn 1 ý tưởng series gần gũi, dễ viral và khiến người xem muốn sở hữu ngay những chú gấu bông thật ngoài đời (cuộc sống thường ngày đáng yêu trong xưởng may gấu bông, tình bạn giữa các chú gấu bông mới may, những pha hậu đậu dễ thương khi gấu bông giúp nhau chỉnh nơ/nhồi bông/gói quà, mở đầu 2 giây gây tò mò bằng hành động, kết tập ấm áp/bất ngờ).',
      `NHIỆM VỤ 2 — VIẾT KỊCH BẢN TỔNG THỂ TRỌN VẸN TỪ ĐẦU ĐẾN KẾT THÚC: Chia sẵn thành ${episodeCount === 'auto' ? '3 đến 5 tập (tự chọn số tập hợp lý nhất để kể trọn câu chuyện có mở đầu, cao trào và cái kết thỏa mãn)' : `đúng ${episodeCount} tập (tối đa 50 tập; nếu nhiều tập hãy viết summaryVi súc tích 1–2 câu mỗi tập để xuất trọn vẹn toàn bộ ${episodeCount} tập trong 1 JSON hợp lệ)`}.`,
      targetSec
        ? `THỜI LƯỢNG MỖI TẬP: Bắt buộc mỗi tập dài HƠN 1 PHÚT (mục tiêu khoảng ${targetSec} giây — khoảng 2 đến 3 phút; AI tự chia 12–25 cảnh phù hợp để kể trọn tình huống bằng hành động).`
        : 'THỜI LƯỢNG MỖI TẬP: Bắt buộc mỗi tập dài KHOẢNG 2 ĐẾN 3 PHÚT (~120–180 giây; AI tự quyết định khoảng 12–22 phân cảnh với nhịp kể chậm rãi, rõ hành động để người xem hiểu trọn vẹn câu chuyện không cần thoại).',
      `PHONG CÁCH HÌNH ẢNH BẮT BUỘC (GẤU BÔNG THẬT): ${style}. Tỷ lệ khung hình 9:16. Hình ảnh PHẢI quay như ảnh thật / video điện ảnh đời thực về NHỮNG CON GẤU BÔNG NHỒI BÔNG VẢI THẬT CẦM NẮM ĐƯỢC ngoài đời (chất liệu vải bông xù, lông cừu sherpa, nhung tăm, đường chỉ may thật, mắt nút nhựa bóng hoặc mắt thêu, độ phồng mềm tự nhiên của bông gòn), TUYỆT ĐỐI KHÔNG PHẢI hoạt hình 3D Pixar/CGI hay vẽ cartoon.`,
      'QUY TẮC PHIM KHÔNG LỜI THOẠI (SILENT VISUAL STORYTELLING): Toàn bộ series KHÔNG có lời thoại nhân vật và KHÔNG có giọng thuyết minh/voiceover. Mọi tình tiết, xung đột, cảm xúc và cú chốt phải diễn tả 100% qua hành động vật lý, tương tác đạo cụ và biểu cảm cơ thể của các chú gấu bông thật (ôm, kéo ruy băng, giấu bông gòn, gật/lắc đầu, vỗ vai, ngã nhào mềm mại, trùm chăn…).',
      'NHÂN VẬT GẤU BÔNG THẬT & BỐI CẢNH ĐỂ TẠO ẢNH THAM CHIẾU:',
      '- Liệt kê 2 đến 5 nhân vật gấu bông thật / thú nhồi bông thật xuyên suốt (KHÔNG tạo diễn viên người thật). Mỗi nhân vật có mã `id` tiếng Anh không dấu duy nhất, mô tả cực kỹ tạo hình sản phẩm gấu bông thật (`faceIdentityEn`: loại thú bông, chất liệu lông vải thật như shaggy plush / sherpa / corduroy, màu lông, mảng màu bụng/mõm, mắt nút hoặc mắt thêu, mũi chỉ khâu, đường may, chiều cao tương đối như 35cm/50cm, phụ kiện nơ vải hay khăn nhỏ gắn liền trên thân) để GIỮ NHẤT QUÁN TẠO HÌNH GẤU BÔNG THẬT từ đầu tới cuối phim.',
      `- Trường \`voiceDescription\`: ghi rõ "Không lời thoại — diễn tả hoàn toàn qua hành động và biểu cảm gấu bông thật". Vẫn điền \`flowVoice\` hợp lệ bất kỳ từ danh sách (${FLOW_VOICES.join(', ')}) để đúng schema dữ liệu.`,
      '- Với mỗi nhân vật gấu bông, viết `imagePromptEn` bằng tiếng Anh để tạo 1 ảnh chụp sản phẩm studio NGUYÊN THÂN TỪ ĐẦU ĐẾN CHÂN (1:1 square full-body real-world studio photograph of ONE real physical handmade stuffed plush toy standing upright) trên phông nền trung tính sạch sẽ, ánh sáng studio tự nhiên thấy rõ sợi vải bông và đường chỉ khâu thật; ghi rõ NOT 3D animation, NOT CGI, NOT cartoon, NOT plastic, NO human hands, NO text, NO watermark.',
      '- Liệt kê 2 đến 5 bối cảnh đời thực tương xứng tỷ lệ gấu bông (`settings`, ví dụ: bàn cắt vải trong xưởng may gấu bông, góc kệ gỗ trưng bày thú bông, phòng ngủ nắng ấm, quầy gói quà…). Mỗi bối cảnh mô tả không gian, vật liệu thật và ánh sáng bằng tiếng Anh (`settingDescriptionEn`, `lightingMoodEn`) và `imagePromptEn` (chụp không gian TRỐNG KHÔNG CÓ NHÂN VẬT/NGƯỜI, tỷ lệ 9:16, không chữ/logo).',
      'CHỈ TRẢ VỀ DUY NHẤT 1 KHỐI JSON HỢP LỆ theo đúng cấu trúc sau (không giải thích ngoài JSON):',
      JSON.stringify({
        trendAnalysis: 'Phân tích ngắn vì sao mô-típ gấu bông thật không lời thoại giúp giữ chân người xem và tạo thiện cảm mua hàng cho kênh Xưởng gấu bông.',
        title: 'Tên series phim ngắn gấu bông hấp dẫn',
        genre: 'Phim ngắn gấu bông thật · Kể chuyện không thoại',
        style,
        logline: 'Tóm tắt 1-2 câu gây tò mò về câu chuyện của các chú gấu bông thật',
        fullStoryArc: 'Tóm tắt trọn vẹn diễn biến phim từ mở đầu, bước ngoặt, cao trào đến cái kết ấm áp/hài hước.',
        characters: [
          {
            id: 'gau_nau',
            name: 'Gấu Nâu Mập',
            role: 'Nhân vật chính - Chú gấu bông nâu cổ điển vụng về nhưng tốt bụng',
            gender: 'other',
            region: 'south',
            voiceDescription: 'Không lời thoại — diễn tả hoàn toàn qua hành động và biểu cảm gấu bông thật.',
            flowVoice: 'Orus',
            faceIdentityEn: 'Real physical 45cm handmade stuffed brown teddy bear made of curly cinnamon sherpa plush fabric, cream stitched muzzle patch, glossy dark button eyes, hand-stitched dark brown thread nose, visible neat stitching seams along ears and rounded belly, soft cotton stuffing, wearing a small checkered cotton ribbon bow around neck',
            defaultOutfitEn: 'small checkered cotton ribbon bow around neck',
            imagePromptEn: 'Photorealistic 1:1 full-body studio product photograph of ONE real physical handmade 45cm stuffed brown teddy bear standing upright, curly cinnamon sherpa plush fur texture, cream stitched muzzle, glossy dark button eyes, hand-stitched thread nose, visible sewing seams, soft cotton stuffing, small checkered cotton ribbon bow, soft natural studio daylight, clean plain neutral background, real toy photography, NOT 3D animation, NOT CGI, NOT cartoon, NO plastic, NO human hands, no text, no watermark'
          }
        ],
        settings: [
          {
            id: 'xuong_gau_bong',
            name: 'Bàn thợ Xưởng gấu bông',
            descriptionVi: 'Bàn gỗ ấm áp trong xưởng may gấu bông với cuộn vải nỉ, giỏ bông gòn trắng, cuộn ruy băng và máy may cổ điển',
            settingDescriptionEn: 'Cozy real-world plush teddy bear workshop wooden workbench, soft white cotton stuffing in a woven basket, colorful satin ribbon spools, folded sherpa fabric rolls, vintage sewing machine and warm desk lamp in background',
            lightingMoodEn: 'Warm golden afternoon sunlight streaming across the wooden workbench',
            imagePromptEn: 'Photorealistic 9:16 vertical real-world photograph of an empty cozy handmade plush toy workshop wooden table, woven basket of fluffy white cotton stuffing, ribbon spools, fabric rolls, sewing machine in soft focus background, warm natural afternoon sunlight, real physical materials, empty scene with no characters, no people, no text, no readable signs, no watermark'
          }
        ],
        episodes: [
          {
            episodeNumber: 1,
            title: 'Tập 1: Tiêu đề gợi tò mò bằng tình huống hành động',
            summaryVi: 'Tóm tắt chi tiết diễn biến không lời thoại của tập 1 (~2-3 phút), rõ nguyên nhân – hành động – kết quả.',
            cliffhangerVi: 'Chi tiết bất ngờ hoặc ấm áp cuối tập khiến người xem muốn xem tiếp.',
            targetDurationSeconds: plushTarget,
            estimatedScenes: plushEstScenes,
            characterIds: ['gau_nau'],
            settingIds: ['xuong_gau_bong'],
            outfitNotesVi: 'Giữ nguyên chất liệu vải bông và nơ vải thật của từng chú gấu bông.'
          }
        ]
      }),
      marker ? `Request marker: ${marker}` : ''
    ].filter(Boolean).join('\n\n');
  }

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

  const resolvedStyle = cleanText(data.style || config.style, 200) || 'Điện ảnh hiện đại 9:16';
  const plushSilent = isPlushSilentStyle(config.style || resolvedStyle);
  const wartimeNostalgia = !plushSilent && isWartimeNostalgiaStyle(config.style || resolvedStyle);

  const rawChars = Array.isArray(data.characters) ? data.characters : [];
  if (!rawChars.length) throw new Error('Kịch bản tổng thể cần ít nhất 1 nhân vật.');
  const usedCharIds = new Set();
  const characters = rawChars.slice(0, 8).map((c, idx) => {
    let id = slugId(c.id || c.name, `char${idx + 1}`);
    while (usedCharIds.has(id)) id = `${id}_${idx + 1}`;
    usedCharIds.add(id);
    const name = cleanText(c.name, 100) || `Nhân vật ${idx + 1}`;
    const faceIdentityEn = cleanText(c.faceIdentityEn || c.appearanceEn, 1500)
      || (plushSilent
        ? `${name}, photorealistic real physical handmade stuffed plush teddy bear with soft fabric fur, stitched seams, and button eyes`
        : wartimeNostalgia
          ? `${name}, authentic 1945-1975 wartime-era Vietnamese person with natural unretouched weathered features and honest eyes`
          : `${name}, realistic Vietnamese adult with consistent recognizable facial features`);
    const defaultOutfitEn = cleanText(c.defaultOutfitEn || c.outfitEn, 800)
      || (plushSilent
        ? 'small cotton ribbon bow'
        : wartimeNostalgia
          ? 'worn traditional brown cotton ba ba shirt or faded olive-green wartime uniform'
          : 'neat everyday modern clothing');
    const flowVoice = FLOW_VOICES.includes(c.flowVoice) ? c.flowVoice : FLOW_VOICES[idx % FLOW_VOICES.length];
    return {
      id,
      name,
      role: cleanText(c.role, 80) || 'Nhân vật',
      gender: ['female', 'male', 'other'].includes(c.gender) ? c.gender : (plushSilent ? 'other' : 'female'),
      region: ['north', 'central', 'south'].includes(c.region) ? c.region : (wartimeNostalgia ? 'north' : 'south'),
      voiceDescription: cleanText(c.voiceDescription, 1000)
        || (plushSilent
          ? 'Không lời thoại — kể chuyện bằng hành động và âm thanh vải bông tự nhiên.'
          : wartimeNostalgia
            ? 'Giọng tiếng Việt trầm ấm, chậm rãi, mộc mạc giàu cảm xúc, phát âm rõ ràng dễ nghe.'
            : 'Giọng tiếng Việt tự nhiên, rõ ràng, truyền cảm.'),
      flowVoice,
      faceIdentityEn,
      defaultOutfitEn,
      imagePromptEn: cleanText(c.imagePromptEn, 2500)
        || (plushSilent
          ? `Photorealistic 1:1 full-body studio photograph of ONE real physical stuffed plush toy (${faceIdentityEn}), upright full head-to-toe view, visible soft plush fabric fur and stitched seams, soft natural studio daylight, clean plain neutral background, real-world toy photography, NOT 3D animation, NOT CGI, NOT cartoon, no text, no watermark`
          : wartimeNostalgia
            ? `Photorealistic 1:1 medium three-quarter character portrait of ${faceIdentityEn}, wearing ${defaultOutfitEn}, authentic 1945-1975 Vietnam wartime-era clothing and hairstyle, zero modern makeup or modern items, warm nostalgic 35mm film daylight, sharp focus on face and outfit details, plain muted neutral background, single person, no text, no watermark`
            : `Photorealistic 1:1 tight head-and-neck close-up headshot from the neck up of ${faceIdentityEn}, cropped strictly at the base of the neck, no shoulders, no torso, no visible clothing, soft natural lighting, sharp focus on face, plain neutral background, single person, no text, no watermark`),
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
    const settingDescriptionEn = cleanText(s.settingDescriptionEn || s.descriptionEn, 1500)
      || (wartimeNostalgia
        ? `${name}, authentic 1945-1975 wartime-era Vietnamese rural thatched house or camp setting, zero modern objects`
        : `${name}, realistic cinematic Vietnamese location`);
    const lightingMoodEn = cleanText(s.lightingMoodEn, 500)
      || (wartimeNostalgia ? 'warm nostalgic 35mm vintage film natural lighting' : 'natural cinematic lighting');
    return {
      id,
      name,
      descriptionVi: cleanText(s.descriptionVi, 1000) || name,
      settingDescriptionEn,
      lightingMoodEn,
      imagePromptEn: cleanText(s.imagePromptEn, 2500)
        || (wartimeNostalgia
          ? `Photorealistic 9:16 vertical cinematic establishing shot of an empty authentic 1945-1975 wartime Vietnam ${settingDescriptionEn}, ${lightingMoodEn}, warm vintage 35mm film tones, zero modern objects, no people, no text, no readable signs, no watermark`
          : `Photorealistic 9:16 vertical cinematic establishing shot of an empty ${settingDescriptionEn}, ${lightingMoodEn}, no people, no text, no readable signs, no watermark`),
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
    genre: cleanText(data.genre, 120) || (plushSilent ? 'Phim ngắn gấu bông thật · Kể chuyện không thoại' : wartimeNostalgia ? 'Phim ngắn hoài niệm thời kháng chiến' : 'Phim ngắn tâm lý / đời thường'),
    style: resolvedStyle,
    logline: cleanText(data.logline, 1500),
    fullStoryArc: cleanText(data.fullStoryArc, 6000),
    ratio: '9:16',
    characters,
    settings,
    episodes
  };
}

function buildCharacterImagePrompt(character, film) {
  if (isPlushSilentStyle(film)) {
    return [
      'Generate ONE single photorealistic square 1:1 full-body studio photograph of ONE real physical handmade stuffed plush toy standing upright from head to toe (NOT a collage, NOT split-screen, NOT 3D Pixar animation, NOT CGI, NOT cartoon, NOT rubber or shiny plastic, NO human hands holding it, NO text, NO labels, NO watermarks).',
      `Film style: ${film?.style || PLUSH_SILENT_STYLE}.`,
      `Plush toy physical identity & materials (MUST look tactile, stitched, and real): ${character.faceIdentityEn}.`,
      character.imagePromptEn,
      'Composition: Square 1:1 full-body product photography showing the entire plush toy upright and centered, crisp macro-level visibility of real soft fabric fur fibers, stitching seams, embroidered or button eyes, and natural cotton stuffing shape, soft even natural studio lighting, clean plain softly blurred neutral studio background. Single plush toy only. No text, no letters, no watermark.'
    ].filter(Boolean).join('\n');
  }
  if (isWartimeNostalgiaStyle(film)) {
    return [
      'Generate ONE single photorealistic square 1:1 medium three-quarter character portrait (head to waist/hips) showing BOTH authentic facial identity AND the exact 1945-1975 wartime-era Vietnamese outfit and hairstyle (NOT a collage, NOT split-screen, NO modern clothing, NO modern makeup, NO modern glasses, NO smartphones or modern watches, NO text, NO labels, NO watermarks).',
      `Film style: ${film.style || WARTIME_NOSTALGIA_STYLE}.`,
      `Authentic 1945-1975 wartime-era Vietnamese facial identity (MUST look natural, unretouched, and period-accurate): ${character.faceIdentityEn}.`,
      `Locked wartime-era outfit & period styling to preserve across the entire episode: ${character.defaultOutfitEn || 'authentic 1945-1975 Vietnamese wartime attire'}.`,
      character.imagePromptEn,
      'Composition: Square 1:1 medium three-quarter portrait clearly showing the face, natural period hairstyle, and full authentic 1945-1975 wartime outfit from head to waist/hips, honest natural weathered or sun-warmed skin texture, expressive eyes, zero modern beauty retouching, warm nostalgic natural daylight with subtle 35mm vintage film texture, plain softly blurred muted neutral background. Single person only. No text, no letters, no watermark.'
    ].filter(Boolean).join('\n');
  }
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
  if (isPlushSilentStyle(film)) {
    return [
      'Generate ONE single photorealistic vertical 9:16 real-world set photograph at plush-toy miniature eye-level scale (tactile real wood, fabric, and workshop surfaces — NOT 3D CGI, NOT cartoon, NO characters, NO plush toys inside the scene, NO people, NO text, NO readable signs, NO watermarks).',
      `Film style: ${film?.style || PLUSH_SILENT_STYLE}.`,
      `Location: ${setting.settingDescriptionEn}.`,
      `Lighting & mood: ${setting.lightingMoodEn}.`,
      setting.imagePromptEn,
      'Composition: Vertical 9:16 real-world cinema set establishing shot with believable physical textures and depth, completely empty of characters and people, unlettered signs and surfaces. No text, no watermark.'
    ].filter(Boolean).join('\n');
  }
  if (isWartimeNostalgiaStyle(film)) {
    return [
      'Generate ONE single photorealistic vertical 9:16 authentic 1945-1975 wartime-era Vietnamese location/setting reference image (NO people, NO characters, NO modern objects, NO smartphones, NO plastic chairs, NO LED bulbs, NO modern buildings, NO text, NO readable signs, NO watermarks).',
      `Film style: ${film.style || WARTIME_NOSTALGIA_STYLE}.`,
      `Authentic 1945-1975 Vietnam location: ${setting.settingDescriptionEn}.`,
      `Lighting & nostalgic 35mm film mood: ${setting.lightingMoodEn}.`,
      setting.imagePromptEn,
      'Composition: Vertical 9:16 calm static eye-level establishing shot of the empty 1945-1975 Vietnamese environment (thatched roof, bamboo, clay walls, weathered wood, ceramic teapot, oil lamp) in warm vintage 35mm film tones. Completely empty of people and strictly free of any modern anachronisms. Unlettered surfaces. No text, no watermark.'
    ].filter(Boolean).join('\n');
  }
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
  const plushSilent = isPlushSilentStyle(film);
  const wartimeNostalgia = !plushSilent && isWartimeNostalgiaStyle(film);
  const hasExplicitTarget = film.config?.targetDurationSeconds && film.config.targetDurationSeconds !== 'auto' && Number.isFinite(Number(episode.targetDurationSeconds));
  const targetHint = hasExplicitTarget
    ? ` (tham khảo mục tiêu ~${Math.max(64, Number(episode.targetDurationSeconds))} giây${plushSilent || wartimeNostalgia ? ' — khoảng 2–3 phút' : ', có thể dài hơn nếu tình huống và hội thoại cần đất diễn'})`
    : (plushSilent
      ? ' (mục tiêu mặc định khoảng 120–180 giây = 2 đến 3 phút để kể trọn câu chuyện không lời thoại)'
      : wartimeNostalgia
        ? ' (mục tiêu mặc định khoảng 120–180 giây = 2 đến 3 phút để kể chậm rãi, sâu lắng và trọn vẹn cảm xúc)'
        : '');
  const durationRule = plushSilent
    ? (isOmni11
      ? `TỰ DO QUYẾT ĐỊNH SỐ CẢNH & THỜI LƯỢNG: Tổng thời lượng tập PHẢI LỚN HƠN 60 GIÂY${targetHint}. AI tự do chia 12–28 phân cảnh (tối đa 40 cảnh) và chọn thời lượng từng cảnh trong {6, 8, 10} giây theo đúng nhịp hành động gấu bông; ưu tiên cảnh 8–10 giây để gấu bông làm trọn 1 hành động rõ nguyên nhân – kết quả.`
      : `TỰ DO QUYẾT ĐỊNH SỐ CẢNH & THỜI LƯỢNG: Tổng thời lượng tập PHẢI LỚN HƠN 60 GIÂY${targetHint} (khoảng 120–180 giây = 2–3 phút; KHÔNG ép mọi cảnh 8s). AI tự do chia 12–25 phân cảnh (tối đa 40 cảnh) với thời lượng từng cảnh từ 4 đến 15 giây:\n- Dùng cảnh DÀI 10–15 giây cho các đoạn gấu bông tương tác, loay hoay xử lý đồ vật, ôm an ủi hoặc cùng nhau làm việc trong xưởng để khán giả theo dõi trọn vẹn hành động.\n- Dùng cảnh NGẮN 4–7 giây cho hook mở đầu gây tò mò, cận cảnh bàn chân bông chạm vào vật, phản ứng ngơ ngác/vui mừng hoặc cú chốt cuối tập.`)
    : wartimeNostalgia
      ? (isOmni11
        ? `AI TỰ QUYẾT ĐỊNH SỐ PHÂN CẢNH & THỜI LƯỢNG (2–3 PHÚT): Tổng thời lượng tập PHẢI ĐẠT KHOẢNG 2 ĐẾN 3 PHÚT (120–180 giây)${targetHint}. AI tự do quyết định số lượng phân cảnh nhỏ (khoảng 14–22 cảnh, tối đa 40 cảnh) và chọn thời lượng từng cảnh trong {4, 6, 8, 10} giây; ưu tiên cảnh 8–10 giây giữ góc máy tĩnh để nhân vật nói chậm rãi, rõ ràng và bộc lộ trọn vẹn biểu cảm.`
        : `AI TỰ QUYẾT ĐỊNH SỐ PHÂN CẢNH & THỜI LƯỢNG (2–3 PHÚT): Tổng thời lượng tập PHẢI ĐẠT KHOẢNG 2 ĐẾN 3 PHÚT (120–180 giây)${targetHint} — KHÔNG ép cứng số cảnh hay bắt mọi cảnh đều 8s. AI tự do quyết định số lượng phân cảnh nhỏ (khoảng 10–20 cảnh, tối đa 40 cảnh) và thời lượng từng cảnh từ 4 đến 15 giây:\n- Ưu tiên các cảnh DÀI 10–15 giây cho hội thoại sâu sắc, tâm sự chân tình hoặc đọc thư giữa 1–2 nhân vật trên góc máy tĩnh để lời nói chậm rãi, tròn vành rõ chữ và cảm xúc thấm sâu.\n- Dùng cảnh NGẮN 5–8 giây cho cận cảnh gương mặt rưng rưng, ánh mắt nhìn kỷ vật (bức thư tay, chiếc khăn rằn, ngọn đèn dầu) hoặc khoảng lặng suy tư.`)
      : (isOmni11
        ? `TỰ DO QUYẾT ĐỊNH SỐ CẢNH & THỜI LƯỢNG: Tổng thời lượng tập PHẢI LỚN HƠN 60 GIÂY${targetHint}. AI tự do quyết định số lượng phân cảnh (ví dụ 8–24 cảnh, tối đa 40 cảnh) và chọn thời lượng từng cảnh trong {4, 6, 8, 10} giây theo đúng nhịp câu chuyện. Ưu tiên cảnh 8–10 giây cho các đoạn hội thoại dẫn dắt/tranh luận có 2–3 lượt đối đáp tự nhiên trong cùng 1 cảnh; chỉ dùng cảnh 4–6 giây cho cú sốc, phản ứng cận mặt hoặc cliffhanger.`
        : `TỰ DO QUYẾT ĐỊNH SỐ CẢNH & THỜI LƯỢNG: Tổng thời lượng tập PHẢI LỚN HƠN 60 GIÂY${targetHint} (có thể 75s, 95s, 120s, 150s+ tùy độ dày tình huống — KHÔNG ép cứng số cảnh hay bắt mọi cảnh đều 8s). AI tự do quyết định số lượng phân cảnh (ví dụ 6–25 cảnh, tối đa 40 cảnh) và thời lượng từng cảnh từ 3 đến 15 giây:\n- Dùng cảnh DÀI 10–15 giây cho các phân đoạn hội thoại cốt lõi, giải thích ngọn ngành, tranh luận tay đôi hoặc giằng xé tâm lý để nhân vật nói đủ ý, đối đáp 2–4 lượt qua lại liền mạch trong CÙNG 1 cảnh.\n- Chỉ dùng cảnh NGẮN 4–7 giây có chủ đích cho hook mở đầu, cận mặt phản ứng, cận macro bằng chứng hoặc cú cắt cliffhanger.`);

  const charList = film.characters.map(c => ({
    id: c.id,
    name: c.name,
    role: c.role,
    ...(plushSilent
      ? { physicalAppearanceEn: c.faceIdentityEn }
      : {
          gender: c.gender,
          region: c.region,
          voiceDescription: c.voiceDescription,
          ...(wartimeNostalgia && c.defaultOutfitEn ? { defaultOutfitEn: c.defaultOutfitEn } : {})
        })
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

  if (plushSilent) {
    const c0 = film.characters[0]?.id || 'gau_nau';
    const c1 = film.characters[Math.min(1, film.characters.length - 1)]?.id || c0;
    const s0 = film.settings[0]?.id || 'xuong_gau_bong';
    return [
      `Bạn là đạo diễn hình ảnh và biên kịch PHIM CÂM GẤU BÔNG THẬT KHÔNG LỜI THOẠI (visual storytelling 9:16 cho TikTok / Facebook Reels / YouTube Shorts) cho kênh "${film.title}". Hãy viết kịch bản phân cảnh chi tiết cho Tập ${episode.episodeNumber}/${film.episodes.length}: "${episode.title}".`,
      `THÔNG TIN PHIM:\n- Thể loại: ${film.genre}\n- Phong cách hình ảnh (BẮT BUỘC ẢNH THẬT GẤU BÔNG VẢI BÔNG, KHÔNG HOẠT HÌNH 3D): ${film.style}\n- Đường dây câu chuyện: ${film.fullStoryArc}`,
      `LIÊN KẾT TỪ TẬP TRƯỚC:\n${recap}`,
      `NỘI DUNG TẬP ${episode.episodeNumber}:\n- Tóm tắt: ${episode.summaryVi}\n- Điểm kết tập (Cliffhanger): ${episode.cliffhangerVi || 'Khoảnh khắc ấm áp hoặc bất ngờ khiến người xem tò mò tập sau'}\n- Ghi chú tạo hình gấu bông tập này: ${episode.outfitNotesVi || 'Giữ đúng chất liệu lông vải bông, đường chỉ khâu, mắt nút và phụ kiện đặc trưng của từng chú gấu bông.'}`,
      `QUYỀN TỰ QUYẾT NHỊP PHIM & THỜI LƯỢNG (2–3 PHÚT):\n${durationRule}`,
      `NGHỆ THUẬT KỂ CHUYỆN KHÔNG LỜI THOẠI BẰNG GẤU BÔNG THẬT (TRỌNG TÂM SỐ 1):\n- TUYỆT ĐỐI KHÔNG THOẠI & KHÔNG THUYẾT MINH: Trong MỌI cảnh, \`audio.dialogue\` PHẢI là mảng rỗng \`[]\`, \`voiceover_vi\` PHẢI là chuỗi rỗng \`""\`, \`audio.narrator\` PHẢI là \`""\`. Cấm tuyệt đối miệng cử động nói chuyện.\n- NGƯỜI XEM HIỂU NGAY QUA HÀNH ĐỘNG & CỐT TRUYỆN: Kể rõ nguyên nhân → hành động vật lý → kết quả trên từng đạo cụ thật (ví dụ: chú gấu bông nhỏ đánh rơi cuộn chỉ/nơ vải, loay hoay không với tới bàn, hai chú gấu bông phối hợp bắc ghế gỗ/đẩy hộp bông, ôm chặt an ủi, chỉnh lại chiếc nơ bị lệch, phủi bụi bông gòn...). Không nhảy cóc mắt xích câu chuyện.\n- NGÔN NGỮ CƠ THỂ GẤU BÔNG THẬT: Diễn tả cảm xúc hoàn toàn bằng cử chỉ mềm mại đặc trưng của thú nhồi bông (nghiêng đầu tò mò, cụp tai rầu rĩ, hai chân trước che mắt, bước lạch bạch trên bàn gỗ, ôm siết thân bông mềm lún nhẹ, nhảy cẫng nhẹ vui mừng).\n- LIÊN KẾT TRƯỜNG ĐOẠN LIỀN MẠCH: Cảnh sau phải nối tiếp tự nhiên từ tư thế, vị trí và đạo cụ của cảnh trước (cùng bối cảnh thì ánh sáng, đạo cụ và tỷ lệ kích thước giữa các chú gấu bông phải nhất quán).`,
      `CẤU TRÚC KỊCH TÍNH 5 NHỊP (gán đúng trường \`beat\` cho từng cảnh):\n1. \`hook\` (Cảnh 1): 2–3 giây đầu tạo tò mò thị giác ngay (ví dụ: đôi mắt nút ngó ra từ giỏ bông gòn, hay sự cố bất ngờ với chiếc nơ/món quà).\n2. \`escalation\` (Nhóm cảnh đẩy nhịp): Thử thách hoặc hiểu lầm tăng dần qua hàng loạt hành động thử – sai – phối hợp dễ thương.\n3. \`turn\` (Nhóm cảnh bước ngoặt): Phát hiện chi tiết quan trọng hoặc hành động cứu nguy bất ngờ xoay chuyển tình huống.\n4. \`climax\` (Nhóm cảnh cao trào): Khoảnh khắc hành động quyết định hoặc cảm xúc vỡ òa ấm áp nhất của tập.\n5. \`cliffhanger\` (Cảnh chốt cuối): Hình ảnh dễ thương, hài hước hoặc gợi mở tập tiếp theo.`,
      `DANH SÁCH NHÂN VẬT GẤU BÔNG THẬT (chỉ giữ đúng \`id\`):\n${JSON.stringify(charList)}`,
      `DANH SÁCH BỐI CẢNH ĐỜI THỰC (chỉ giữ đúng \`id\`):\n${JSON.stringify(settingList)}`,
      `QUY TẮC QUAY DỰNG GẤU BÔNG THẬT 9:16 & PROMPT FLOW:\n- Khung hình dọc 9:16 ưu tiên **1–2 nhân vật gấu bông/cảnh** (\`characterIds.length <= 2\`) ở góc máy ngang tầm mắt gấu bông (eye-level miniature cinematography) để thấy rõ chất liệu lông vải thật và thao tác tay bông.\n- Trong \`video_prompt_en\`: viết tiếng Anh điện ảnh thực tế **90–150 từ/cảnh**. PHẢI nhấn mạnh đây là **real physical handmade stuffed plush teddy bears filmed on a real-world cinema camera** (thấy rõ sợi lông vải sherpa/velvet, đường chỉ khâu thật, độ lún mềm của bông gòn khi chạm, ánh sáng thực ấm áp tự nhiên, độ sâu trường ảnh thật). TUYỆT ĐỐI KHÔNG dùng từ gợi phong cách hoạt hình/CGI; ngược lại nêu rõ nét chân thực vật lý.\n- Phân bổ nhịp hành động rõ theo giây khớp \`duration_seconds\` (ví dụ \`0-4s\`, \`4-8s\`, \`8-12s\`), nêu rõ tay nào cầm đồ vật gì, chuyển động máy đa dạng (\`35mm eye-level tracking\`, \`50mm cozy two-shot\`, \`85mm tactile macro insert\`, \`100mm close-up on stitched paws\`).\n- ÂM THANH FOLEY & NHẠC KHÔNG LỜI: \`audio.ambience\` mô tả âm thanh vật lý thật bằng tiếng Anh (soft cotton fabric rustle, gentle wooden table thud, subtle sewing workshop hum). \`audio.music\` mô tả nhạc nền KHÔNG LỜI giàu cảm xúc bằng tiếng Anh (warm acoustic guitar and gentle music-box piano melody, strictly instrumental with no vocals). \`dialogue: []\`, \`narrator: ""\`.`,
      'CHỈ TRẢ VỀ DUY NHẤT 1 KHỐI JSON HỢP LỆ theo mẫu minh họa:',
      JSON.stringify({
        title: episode.title,
        summary: episode.summaryVi,
        scenes: [
          {
            id: 1,
            beat: 'hook',
            duration_seconds: 10,
            shotType: '50mm Eye-Level Medium Two-Shot',
            cameraMove: 'Gentle handheld glide along the wooden workbench at teddy bear eye level',
            characterIds: c0 === c1 ? [c0] : [c0, c1],
            settingId: s0,
            outfitHairNote: 'Giữ nguyên chất liệu vải bông thật và nơ vải cổ của từng chú gấu.',
            description_vi: 'Cảnh mở đầu không lời thoại: chú gấu bông nâu phát hiện chiếc nơ vải rơi cạnh giỏ bông gòn trên bàn gỗ xưởng và loay hoay nhặt lại.',
            voiceover_vi: '',
            video_prompt_en: '9:16 vertical live-action real-world cinema shot at plush toy eye level, 50mm lens f/2.0. Warm golden afternoon sunlight across a real wooden workshop table surrounded by cotton stuffing baskets and fabric rolls. 0-3s: A real physical handmade brown sherpa plush teddy bear with glossy button eyes and visible stitched seams steps clumsily forward across the wood, tilting its stuffed head when spotting a small checkered ribbon lying near the basket. 3-7s: It bends down with natural soft plush compression, carefully pinching the ribbon with both stuffed paws. 7-10s: It hugs the ribbon happily against its stitched belly, ears bobbing softly. Tactile real fabric fur fibers, realistic weight and shadows, no CGI, no cartoon.',
            negative_prompt_en: 'cartoon, 3D animation, Pixar, CGI, plastic toy, human face, talking mouth, lip movement, extra limbs, morphing, identity swap, text, subtitles, logos, watermarks',
            audio: {
              mode: 'native',
              narrator: '',
              dialogue: [],
              ambience: 'Soft plush fabric rustling, gentle muffled paw taps on wooden workbench, faint cozy workshop air.',
              music: 'Playful warm plucked acoustic guitar and soft felt piano melody, strictly instrumental, no vocals.'
            }
          }
        ]
      }),
      marker ? `Request marker: ${marker}` : ''
    ].filter(Boolean).join('\n\n');
  }

  if (wartimeNostalgia) {
    const c0 = film.characters[0]?.id || 'me_hoa';
    const c1 = film.characters[Math.min(1, film.characters.length - 1)]?.id || c0;
    const s0 = film.settings[0]?.id || 'hien_nha_tranh';
    return [
      `Bạn là đạo diễn và biên kịch PHIM NGẮN HOÀI NIỆM THỜI KHÁNG CHIẾN CHỐNG PHÁP (1945–1954) / CHỐNG MỸ (1955–1975) CỦA VIỆT NAM, kể chuyện bằng góc máy đơn giản ít chuyển động để AI tạo video ổn định và tập trung tối đa vào biểu cảm cùng hội thoại sâu sắc cho khán giả thế hệ cũ. Hãy viết kịch bản phân cảnh chi tiết cho Tập ${episode.episodeNumber}/${film.episodes.length}: "${episode.title}" thuộc series "${film.title}".`,
      `THÔNG TIN PHIM:\n- Thể loại: ${film.genre}\n- Phong cách & mốc thời gian (BẮT BUỘC CHUẨN THỜI KHÁNG CHIẾN 1945–1975): ${film.style}\n- Đường dây câu chuyện: ${film.fullStoryArc}`,
      `LIÊN KẾT TỪ TẬP TRƯỚC:\n${recap}`,
      `NỘI DUNG TẬP ${episode.episodeNumber}:\n- Tóm tắt: ${episode.summaryVi}\n- Điểm kết tập: ${episode.cliffhangerVi || 'Khoảnh khắc lắng đọng, dư âm ấm áp gợi nhớ ký ức xưa'}\n- Trang phục & kiểu tóc chuẩn thời kỳ tập này: ${episode.outfitNotesVi || 'Áo bà ba nâu/đen, khăn rằn, quân phục bộ đội màu xanh úa hoặc kaki bạc màu, tóc búi thấp hoặc cắt gọn giản dị đúng thời 1945–1975.'}`,
      `QUYỀN TỰ QUYẾT SỐ PHÂN CẢNH & THỜI LƯỢNG (2–3 PHÚT):\n${durationRule}`,
      `NGHỆ THUẬT VIẾT THOẠI SÂU SẮC, DỄ NGHE, DỄ HIỂU CHO THẾ HỆ CŨ (TRỌNG TÂM SỐ 1):\n- MẠCH TRUYỆN RÕ RÀNG, TỪ TỐN: Kể theo trình tự tự nhiên, dễ theo dõi từ đầu đến cuối; không cắt giật gây rối mắt, không twist phức tạp khó hiểu. Khán giả lớn tuổi nghe và xem là hiểu ngay hoàn cảnh, nỗi lòng và tình cảm của nhân vật.\n- HỘI THOẠI CHẬM RÃI, GIÀU TÌNH NGƯỜI: Viết câu văn tiếng Việt mộc mạc, sâu sắc, ấm áp tình gia đình / tình làng nghĩa xóm / tình đồng đội; có khoảng nghỉ tự nhiên giữa các câu để nhân vật nói chậm, tròn vành rõ chữ. Cảnh 10–15s viết 2–3 lượt đối đáp ngắn gọn, thấm thía (~20–36 từ) chứ KHÔNG nhồi quá nhiều chữ ép nói nhanh.\n- XƯNG HÔ CHUẨN MỰC THỜI XƯA: Dùng đúng xưng hô thời kháng chiến và vùng miền (*thầy – u*, *má – con*, *mẹ – con*, *anh – em*, *bác – cháu*, *đồng chí*); CẤM từ lóng hiện đại hay ngôn ngữ mạng.\n- TỰ SỰ NỘI TÂM (\`voiceover_vi\`): Có thể dùng lời đọc thư hoặc lời tự sự trầm ấm, chậm rãi khi nhân vật lặng người suy tư để tăng chiều sâu hoài niệm.`,
      `CẤU TRÚC KỊCH TÍNH 5 NHỊP MẠCH LẠC (gán đúng trường \`beat\`):\n1. \`hook\` (Cảnh 1): Mở đầu ngay bằng hình ảnh hoặc câu nói gợi ký ức xưa (ánh đèn dầu, bức thư tay, tiếng dế đêm, lời dặn thân thương).\n2. \`escalation\` (Nhóm cảnh đẩy nhịp): Chia sẻ hoàn cảnh, nỗi lo hoặc câu chuyện thời chiến qua đối đáp chậm rãi, biểu cảm chân thành.\n3. \`turn\` (Nhóm cảnh bước ngoặt): Chi tiết kỷ vật, bức thư, hoặc lời thú nhận chân tình chạm vào tim người xem.\n4. \`climax\` (Nhóm cảnh cao trào): Giây phút cảm xúc sâu lắng, rưng rưng hoặc ấm áp tình người nhất (tập trung cận mặt, ánh mắt, nụ cười hiền hoặc giọt nước mắt kìm nén).\n5. \`cliffhanger\` (Cảnh chốt cuối): Khoảnh khắc dư âm sâu lắng, lời hẹn ngày trở về hoặc hình ảnh gợi nhớ tập tiếp theo.`,
      `DANH SÁCH NHÂN VẬT (chỉ giữ đúng \`id\`):\n${JSON.stringify(charList)}`,
      `DANH SÁCH BỐI CẢNH THỜI KHÁNG CHIẾN (chỉ giữ đúng \`id\`):\n${JSON.stringify(settingList)}`,
      `QUY TẮC GÓC MÁY TĨNH ĐƠN GIẢN (CHỐNG LỖI AI) & CHUẨN BỐI CẢNH 1945–1975:\n- GÓC MÁY CỐ ĐỊNH, ÍT CHUYỂN ĐỘNG: Mọi cảnh PHẢI dùng setup đơn giản trên chân máy (\`Locked-off static tripod medium close-up\`, \`Stationary eye-level two-shot\`, \`Locked 50mm over-the-shoulder\`, \`Static 85mm close-up\`). TUYỆT ĐỐI CẤM lia máy nhanh, xoay vòng (orbit), rượt đuổi hay chuyển động phức tạp.\n- BỐ CỤC TĨNH ĐỂ GIỮ MẶT & TAY CHUẨN: Ưu tiên **1–2 nhân vật/cảnh** (\`characterIds.length <= 2\`) đang ngồi hoặc đứng yên trò chuyện bên bàn gỗ, chõng tre, hiên nhà tranh; hành động nhẹ nhàng tối thiểu (chậm rãi cầm chén nước chè, mở lá thư giấy ố vàng, gật đầu, nắm tay, chớp mắt rưng rưng) để AI tập trung hoàn toàn vào **biểu cảm khuôn mặt và khớp khẩu hình tiếng Việt**.\n- ĐÚNG MỐC THỜI GIAN 1945–1975 & ĐỒNG NHẤT TRANG PHỤC XUYÊN SUỐT TẬP PHIM: Mọi cảnh trong tập PHẢI giữ nguyên đúng bộ trang phục, màu vải, kiểu tóc và phụ kiện theo ảnh tham chiếu (\`defaultOutfitEn\`) từ cảnh đầu đến cảnh cuối; tuyệt đối không tự ý thay đổi trang phục giữa các cảnh. Đạo cụ và không gian trong \`video_prompt_en\` (80–135 từ/cảnh) phải thuần thời kháng chiến (áo bà ba sờn, quân phục bộ đội xưa, khăn rằn, đèn dầu, ca sắt tráng men, lá thư giấy), tông màu phim 35mm xưa ấm áp; CẤM điện thoại, ghế nhựa, đèn LED hay bất kỳ đồ vật hiện đại nào. KHÔNG mô tả máu me, xác chết, bom nổ hay cảnh bắn giết.\n- ÂM THANH: \`audio.ambience\` viết bằng **tiếng Anh** thật êm dịu (gentle dusk crickets, soft bamboo rustling, faint oil lamp crackle). \`audio.music\` viết bằng **tiếng Anh** thật nhẹ nhàng, hoài niệm và KHÔNG lấn tiếng nói (gentle nostalgic solo acoustic guitar and soft warm bamboo flute underscore, quiet background volume). \`mode: "native"\`, khẩu hình khớp lời tiếng Việt, không chữ/phụ đề/logo trên hình.`,
      'CHỈ TRẢ VỀ DUY NHẤT 1 KHỐI JSON HỢP LỆ theo mẫu minh họa (góc máy tĩnh đơn giản, giàu biểu cảm và lời thoại sâu sắc):',
      JSON.stringify({
        title: episode.title,
        summary: episode.summaryVi,
        scenes: [
          {
            id: 1,
            beat: 'hook',
            duration_seconds: 12,
            shotType: '50mm Static Medium Two-Shot',
            cameraMove: 'Locked-off static tripod shot, zero camera movement',
            characterIds: c0 === c1 ? [c0] : [c0, c1],
            settingId: s0,
            outfitHairNote: 'Mẹ Hoa mặc áo bà ba nâu sờn, tóc búi thấp; Minh mặc quân phục bộ đội xanh úa thời kháng chiến.',
            description_vi: 'Dưới ánh đèn dầu ấm bên hiên nhà tranh, hai mẹ con ngồi bên chõng tre trước giờ lên đường, người mẹ khẽ nắm tay con dặn dò sâu lắng.',
            voiceover_vi: '',
            video_prompt_en: '9:16 vertical authentic 1960s Vietnam wartime drama, locked-off static tripod 50mm medium close-up, warm nostalgic 35mm film grain. On a quiet thatched-roof house veranda lit softly by a glass kerosene oil lamp at dusk, a 52-year-old rural mother in a worn brown ba ba shirt sits calmly on a bamboo cot beside her 22-year-old son in a faded olive-green Liberation Army uniform. 0-5s: Keeping the camera completely steady, the mother gently holds her son\'s hand on the wooden table, her eyes glistening with quiet warmth as she speaks slowly. 5-12s: The son looks down thoughtfully, nods gently with an earnest soft smile, and replies calmly. Minimal natural hand movement, crisp facial micro-expressions, zero modern items.',
            negative_prompt_en: 'modern clothing, smartphone, plastic chair, LED lights, modern building, fast camera movement, shaky cam, graphic violence, blood, identity swap, face distortion, extra limbs, text, subtitles, logos, watermarks',
            audio: {
              mode: 'native',
              narrator: '',
              dialogue: [
                { speaker: c0, delivery: 'warm, slow, deeply affectionate maternal voice', text: 'Đi xa nhớ giữ gìn sức khỏe nghe con, ở nhà thầy u vẫn mong tin con từng ngày.' },
                ...(c0 !== c1 ? [{ speaker: c1, delivery: 'calm, sincere, reassuring young voice', text: 'Mẹ đừng lo nhiều, con hứa sẽ bình an trở về bên mẹ.' }] : [])
              ],
              ambience: 'Quiet Vietnamese countryside dusk, gentle crickets and soft bamboo breeze.',
              music: 'Soft nostalgic solo acoustic guitar and warm bamboo flute underscore, very gentle and never overpowering speech.'
            }
          }
        ]
      }),
      marker ? `Request marker: ${marker}` : ''
    ].filter(Boolean).join('\n\n');
  }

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
  const plushSilent = isPlushSilentStyle(film);
  const wartimeNostalgia = !plushSilent && isWartimeNostalgiaStyle(film);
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
    const dialogue = plushSilent
      ? []
      : (Array.isArray(rawAudio.dialogue)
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
        : []);
    const voiceover = plushSilent ? '' : cleanText(scene.voiceover_vi, 2000);
    let narrator = plushSilent ? '' : cleanText(rawAudio.narrator, 40);
    if (!plushSilent && voiceover && (!narrator || !charIds.has(narrator))) narrator = speakers[0].id;

    // Ensure every speaking character is included in sceneCharIds so their portrait is attached.
    const mergedCharIds = [...new Set([...sceneCharIds, ...dialogue.map(d => d.speaker)])];
    const audio = validateAudio({
      mode: rawAudio.mode === 'external' ? 'external' : 'native',
      narrator,
      dialogue,
      ambience: cleanText(rawAudio.ambience, 1000) || (plushSilent
        ? 'Soft tactile plush fabric rustling, subtle cozy room tone.'
        : wartimeNostalgia
          ? 'Quiet Vietnamese countryside dusk, gentle bamboo breeze and warm oil lamp stillness.'
          : 'Subtle realistic room tone.'),
      music: cleanText(rawAudio.music, 1000) || (plushSilent
        ? 'Warm expressive instrumental piano and acoustic strings underscore, no vocals.'
        : wartimeNostalgia
          ? 'Gentle nostalgic solo acoustic guitar and soft bamboo flute underscore, quiet behind dialogue.'
          : 'Minimal cinematic underscore.'),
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
      negative_prompt_en: cleanText(scene.negative_prompt_en, 1500) || (plushSilent
        ? 'cartoon, 3D animation, Pixar, CGI, plastic toy, human face, talking mouth, lip movement, extra limbs, morphing, identity swap, text, subtitles, logos, watermarks'
        : wartimeNostalgia
          ? 'modern clothing, smartphone, plastic chair, LED lights, modern building, fast camera movement, shaky cam, graphic violence, blood, identity swap, face distortion, extra limbs, text, subtitles, logos, watermarks'
          : 'identity swap, face distortion, extra limbs, text, subtitles, logos, watermarks'),
      audio,
      ...(plushSilent
        ? { plushRealism: true, silentStory: true, flexibleAppearance: false }
        : wartimeNostalgia
          ? { wartimeNostalgia: true, flexibleAppearance: false }
          : { flexibleAppearance: true })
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
  PLUSH_SILENT_STYLE,
  WARTIME_NOSTALGIA_STYLE,
  isPlushSilentStyle,
  isWartimeNostalgiaStyle,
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

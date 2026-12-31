const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_SCRIPTS_DIR = 'E:\\Tools\\ComfyColab\\kich-ban';
const DEFAULT_OUTPUTS_DIR = 'E:\\Tools\\ComfyColab\\outputs';

const RESERVED_WINDOWS_NAMES = new Set([
  'CON', 'PRN', 'AUX', 'NUL',
  'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
  'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9'
]);

function sanitizePathSegment(value, fallback = 'item') {
  let clean = String(value ?? '')
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/[. ]+$/g, '');
  if (!clean || clean === '.' || clean === '..') clean = fallback;
  if (RESERVED_WINDOWS_NAMES.has(clean.toUpperCase())) clean = '_' + clean;
  return clean.slice(0, 120).replace(/[. ]+$/g, '') || fallback;
}

function scriptOutputDir(outputsRoot, scriptPath) {
  const stem = path.basename(scriptPath, path.extname(scriptPath));
  return path.join(outputsRoot || DEFAULT_OUTPUTS_DIR, sanitizePathSegment(stem, 'script'));
}

function sceneOutputFile(outputDir, sceneId) {
  return path.join(outputDir, sanitizePathSegment(String(sceneId), 'scene') + '.mp4');
}

function normalizeText(value) {
  return String(value ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function stripH3EditBoilerplate(text) {
  return String(text ?? '')
    .replace(/^\s*Edit\s+the\s+(?:photograph|image|picture)\s+in\s+<Picture\s*\d+>\.\s*/i, '')
    .replace(/^\s*Keep\s+(?:ONLY\s+)?the\s+exact\s+same\s+camera\s+angle[^:.\n]*?(?:completely\s+identical|identical)\s*[:.]\s*/i, '')
    .replace(/\bChange\s+only\s+[^:.\n]*?:\s*/gi, ' ')
    .trim();
}

function stripReferenceTags(text) {
  return normalizeText(
    stripH3EditBoilerplate(text)
      .replace(/\[reference generation\]/gi, '')
      .replace(/<Picture\s*\d+>/gi, 'the described scene')
      .replace(/Picture\s+1\b/gi, 'the opening frame')
      .replace(/Picture\s+2\b/gi, 'the final frame')
      .replace(/<Subject\s*(\d+)>/gi, 'subject $1')
      .replace(/\b(macro|documentary|horror|action|close-up|aerial|drone|pov)?\s*photograph(s)?\b/gi, 'cinematic video shot$2')
      .replace(/\blive-action\s+still\b/gi, 'live-action video frame')
      .replace(/\s{2,}/g, ' ')
  );
}

function buildDurationHeader(raw, entry) {
  const ratio = String(raw?.project?.aspect_ratio || raw?.ratio || '9:16').trim() || '9:16';
  const orientation = ratio === '9:16' ? 'vertical 9:16' : ratio === '16:9' ? 'widescreen 16:9' : ratio;
  const durationVal = Number(entry?.duration ?? entry?.duration_seconds);
  const durationText = Number.isFinite(durationVal) && durationVal > 0
    ? ` (about ${durationVal} seconds)`
    : '';
  return `Create a cinematic live-action ${orientation} video${durationText}, realistic lighting and physics, no on-screen text, no subtitles, no watermarks. Start a brand-new standalone clip — do NOT extend, continue, or repeat any previous video.`;
}

function softenGeminiVideoPrompt(prompt) {
  const replacements = [
    [/\bdocumentary horror action\b/gi, 'dramatic suspenseful'],
    [/\burban-horror\b/gi, 'atmospheric mystery'],
    [/\bhorror\b/gi, 'suspenseful mystery'],
    [/\bthriller\b/gi, 'dramatic'],
    [/\bspine-chilling\b/gi, 'mysterious'],
    [/\bchillingly\b/gi, 'calmly'],
    [/\bterrifying\b/gi, 'dramatic'],
    [/\bhaunting\b/gi, 'atmospheric'],
    [/\beerie\b/gi, 'quiet misty'],
    [/\bcreepy\b/gi, 'mysterious'],
    [/\bghostly\b/gi, 'faint misty'],
    [/\bunseen figure\b/gi, 'customer'],
    [/\bpale wet wrinkled fingertips\b/gi, 'rain-dampened customer hand'],
    [/\bpale wet fingers\b/gi, 'rain-dampened gloved hand'],
    [/\bwrinkled fingertips\b/gi, 'damp fingertips'],
    [/\bsoggy yellowed antique paper banknote\b/gi, 'damp vintage paper voucher'],
    [/\bsoggy antique banknote\b/gi, 'damp vintage paper ticket'],
    [/\bantique paper banknote\b/gi, 'folded vintage paper ticket'],
    [/\bbanknote\b/gi, 'paper ticket'],
    [/\bangry red\b/gi, 'bright red'],
    [/\bviolently\b/gi, 'suddenly'],
    [/\bviolent\b/gi, 'forceful'],
    [/\bdead calm\b/gi, 'completely calm'],
    [/\bdocumentary photograph\b/gi, 'cinematic video shot'],
    [/\bmacro photograph\b/gi, 'macro video shot'],
    [/\bphotograph\b/gi, 'video shot']
  ];
  let out = normalizeText(prompt);
  for (const [pattern, target] of replacements) {
    out = out.replace(pattern, target);
  }
  if (out.length > 2200) {
    const sections = out.split(/\n\n+/);
    const kept = [];
    let len = 0;
    for (const sec of sections) {
      if (kept.length >= 2 && len + sec.length > 2200) break;
      kept.push(sec);
      len += sec.length + 2;
    }
    out = kept.join('\n\n').slice(0, 2200).trim();
  }
  return out;
}

function buildShotsPrompt(raw, shot) {
  const parts = [buildDurationHeader(raw, shot)];
  const style = normalizeText(raw?.project?.style);
  const assets = raw?.assets && typeof raw.assets === 'object' ? raw.assets : {};
  const refs = Array.isArray(shot?.refs) ? shot.refs : [];

  const visualDescriptions = [];
  for (const refKey of refs) {
    const asset = assets[refKey];
    if (!asset?.gen_prompt) continue;
    visualDescriptions.push(stripReferenceTags(asset.gen_prompt));
  }
  if (visualDescriptions.length) {
    parts.push('Visual setup:\n' + visualDescriptions.join('\n'));
  }

  const p = shot?.prompt && typeof shot.prompt === 'object' ? shot.prompt : {};
  const summary = stripReferenceTags(p.summary);
  const detail = stripReferenceTags(p.detail);
  const sound = stripReferenceTags(p.sound);

  if (summary) parts.push('Scene overview:\n' + summary);
  if (detail) parts.push('Action & camera:\n' + detail);
  if (sound) parts.push('Audio & SFX:\n' + sound);
  if (style && !(visualDescriptions.length && detail)) parts.push('Visual style:\n' + style);
  return normalizeText(parts.join('\n\n'));
}

function buildExtendShotsPrompt(raw, shot) {
  const durationVal = parseDuration(shot?.duration ?? shot?.duration_seconds) || 10;
  const parts = [
    `Extend the immediately previous video seamlessly by about ${durationVal} more seconds starting directly from its exact final frame (same camera perspective, same exact location, same lighting, same props, continuous real-time motion — zero jump cut, zero scene reset, no on-screen text, no subtitles, no watermarks).`
  ];
  const p = shot?.prompt && typeof shot.prompt === 'object' ? shot.prompt : {};
  const summary = stripReferenceTags(p.summary);
  const detail = stripReferenceTags(p.detail);
  const sound = stripReferenceTags(p.sound);

  if (!detail) {
    const assets = raw?.assets && typeof raw.assets === 'object' ? raw.assets : {};
    const refs = Array.isArray(shot?.refs) ? shot.refs : [];
    const visualDescriptions = [];
    for (const refKey of refs) {
      const asset = assets[refKey];
      if (!asset?.gen_prompt) continue;
      visualDescriptions.push(stripReferenceTags(asset.gen_prompt));
    }
    if (visualDescriptions.length) {
      parts.push('Visual setup:\n' + visualDescriptions.join('\n'));
    }
  }

  if (summary) parts.push('Continuation overview:\n' + summary);
  if (detail) parts.push(`Next ${durationVal} seconds action & camera:\n` + detail);
  if (sound) parts.push('Audio & SFX:\n' + sound);
  return normalizeText(parts.join('\n\n'));
}

function buildItemsPrompt(raw, item) {
  const parts = [buildDurationHeader(raw, item)];
  const style = normalizeText(raw?.project?.style);
  const firstPrompt = stripReferenceTags(item?.first_frame?.gen_prompt);
  const lastPrompt = stripReferenceTags(item?.last_frame?.edit_prompt);
  const motion = stripReferenceTags(item?.video_prompt?.motion);
  const sound = stripReferenceTags(item?.video_prompt?.sound);
  const specObj = item?.cutting_spec || item?.cleaning_spec || null;

  if (firstPrompt) parts.push('Opening frame:\n' + firstPrompt);
  if (specObj && typeof specObj === 'object') {
    const lines = Object.entries(specObj)
      .filter(([, v]) => v !== undefined && v !== null && String(v).trim())
      .map(([k, v]) => `- ${k.replace(/_/g, ' ')}: ${String(v).trim()}`);
    if (lines.length) parts.push('Object & physics details:\n' + lines.join('\n'));
  }
  if (motion) parts.push('Video action & motion:\n' + motion);
  if (lastPrompt) parts.push('Ending state:\n' + lastPrompt);
  if (sound) parts.push('Audio & SFX:\n' + sound);
  if (style) parts.push('Visual style:\n' + style);
  return normalizeText(parts.join('\n\n'));
}

function buildScenesPrompt(raw, scene) {
  const parts = [buildDurationHeader(raw, scene)];
  const main = normalizeText(scene?.video_prompt_en || scene?.prompt || scene?.description_vi);
  const voiceover = normalizeText(scene?.voiceover_vi);
  const negative = normalizeText(scene?.negative_prompt_en);
  if (main) parts.push('Scene prompt:\n' + main);
  if (voiceover) parts.push('Narration / dialogue (Vietnamese):\n' + voiceover);
  if (negative) parts.push('Avoid:\n' + negative);
  return normalizeText(parts.join('\n\n'));
}

function buildGeminiVideoPrompt(raw, entry, format) {
  if (format === 'shots') return buildShotsPrompt(raw, entry);
  if (format === 'items') return buildItemsPrompt(raw, entry);
  return buildScenesPrompt(raw, entry);
}

function detectFormat(raw) {
  if (raw && Array.isArray(raw.shots) && raw.shots.length) return { format: 'shots', list: raw.shots };
  if (raw && Array.isArray(raw.items) && raw.items.length) return { format: 'items', list: raw.items };
  if (raw && Array.isArray(raw.scenes) && raw.scenes.length) return { format: 'scenes', list: raw.scenes };
  return null;
}

function parseDuration(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function normalizeFolderName(value) {
  const clean = String(value ?? '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');
  if (!clean || clean === '.' || clean === 'Gốc') return 'Gốc';
  return clean;
}

function listScriptFolders(scriptsRoot = DEFAULT_SCRIPTS_DIR) {
  const resolvedScripts = path.resolve(String(scriptsRoot || DEFAULT_SCRIPTS_DIR));
  if (!fs.existsSync(resolvedScripts)) {
    return {
      scriptsDir: resolvedScripts,
      folders: [],
      categories: [],
      warnings: [`Thư mục kịch bản không tồn tại: ${resolvedScripts}`]
    };
  }

  const folders = [];
  function walk(dir) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    let jsonCount = 0;
    const subdirs = [];
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
        subdirs.push(path.join(dir, entry.name));
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.json')) {
        jsonCount++;
      }
    }
    if (jsonCount > 0) {
      const relDir = path.relative(resolvedScripts, dir).replace(/\\/g, '/');
      const name = relDir && relDir !== '.' ? relDir : 'Gốc';
      folders.push({ name, count: jsonCount });
    }
    for (const sub of subdirs) walk(sub);
  }
  walk(resolvedScripts);

  folders.sort((a, b) => a.name.localeCompare(b.name, 'vi', { numeric: true }));
  return {
    scriptsDir: resolvedScripts,
    folders,
    categories: folders.map(f => f.name),
    warnings: []
  };
}

function collectDirectJsonFilesInFolder(resolvedScripts, folderName) {
  const folder = normalizeFolderName(folderName);
  const targetDir = folder === 'Gốc' ? resolvedScripts : path.resolve(resolvedScripts, folder);
  if (targetDir !== resolvedScripts && !targetDir.startsWith(resolvedScripts + path.sep)) {
    return { valid: false, files: [] };
  }
  let entries;
  try {
    entries = fs.readdirSync(targetDir, { withFileTypes: true });
  } catch {
    return { valid: true, files: [] };
  }
  const files = [];
  for (const entry of entries) {
    if (entry.isFile() && entry.name.toLowerCase().endsWith('.json')) {
      files.push(path.join(targetDir, entry.name));
    }
  }
  return { valid: true, files };
}

function parseScriptFile(scriptPath, outputsRoot = DEFAULT_OUTPUTS_DIR, options = {}) {
  const includePrompts = options?.includePrompts !== false;
  const fullPath = path.resolve(String(scriptPath || ''));
  if (!fullPath || !fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
    throw new Error(`Không tìm thấy file kịch bản: ${fullPath}`);
  }
  const text = fs.readFileSync(fullPath, 'utf8').replace(/^\uFEFF/, '');
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new Error(`JSON không hợp lệ (${path.basename(fullPath)}): ${err.message}`);
  }
  const detected = detectFormat(raw);
  if (!detected) {
    throw new Error(`File ${path.basename(fullPath)} không có mảng shots, items hoặc scenes hợp lệ.`);
  }
  const fileName = path.basename(fullPath);
  const scriptStem = path.basename(fullPath, path.extname(fullPath));
  const outputDir = scriptOutputDir(outputsRoot, fullPath);
  const title = normalizeText(raw?.project?.title || raw?.title || scriptStem);
  const aspectRatio = String(raw?.project?.aspect_ratio || raw?.ratio || '9:16').trim() || '9:16';
  const template = raw?.template ? String(raw.template) : null;

  const seenIds = new Set();
  let prevId = null;
  const scenes = detected.list.map((entry, idx) => {
    const rawId = entry?.id !== undefined && entry?.id !== null && String(entry.id).trim() !== ''
      ? String(entry.id).trim()
      : `SCENE_${String(idx + 1).padStart(2, '0')}`;
    let id = rawId;
    if (seenIds.has(id)) id = `${rawId}_${idx + 1}`;
    seenIds.add(id);

    const prevSceneId = idx > 0 ? prevId : null;
    prevId = id;
    const rawExtend = detected.format === 'shots' && Boolean(entry?.extend_from_prev ?? entry?.extendFromPrev ?? false);
    const extendFromPrev = Boolean(idx > 0 && rawExtend);
    const extendPrompt = includePrompts && extendFromPrev ? buildExtendShotsPrompt(raw, entry) : null;

    const outputFile = sceneOutputFile(outputDir, id);
    let exists = false;
    let fileSize = 0;
    let mtimeMs = 0;
    try {
      const st = fs.statSync(outputFile);
      if (st.isFile() && st.size > 1000) {
        exists = true;
        fileSize = st.size;
        mtimeMs = st.mtimeMs;
      }
    } catch {}

    return {
      id,
      index: idx,
      title: normalizeText(entry?.title || entry?.description_vi || `Phân cảnh ${id}`),
      duration: parseDuration(entry?.duration ?? entry?.duration_seconds),
      prompt: includePrompts ? buildGeminiVideoPrompt(raw, entry, detected.format) : '',
      extendFromPrev,
      prevSceneId,
      extendPrompt,
      outputFile,
      exists,
      fileSize,
      mtimeMs
    };
  });

  const existingCount = scenes.filter(s => s.exists).length;
  return {
    filePath: fullPath,
    fileName,
    scriptStem,
    title,
    aspectRatio,
    format: detected.format,
    template,
    outputDir,
    scenes,
    totalScenes: scenes.length,
    existingCount
  };
}

function collectJsonFiles(rootDir) {
  const results = [];
  function walk(dir) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
        walk(full);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.json')) {
        results.push(full);
      }
    }
  }
  walk(rootDir);
  return results;
}

function extractEpisodeOrder(script) {
  const sources = [String(script?.title || ''), String(script?.fileName || '')];
  for (const src of sources) {
    const m = src.match(/(?:tập|tap|ep(?:isode)?)\s*[#._-]?\s*(\d+)/i);
    if (m) return Number(m[1]);
  }
  const fileMatch = String(script?.fileName || '').match(/(?:^|[_\-\s])(\d+)(?=[_\-\s.]|$)/);
  return fileMatch ? Number(fileMatch[1]) : null;
}

function scanScriptsDirectory(scriptsRoot = DEFAULT_SCRIPTS_DIR, outputsRoot = DEFAULT_OUTPUTS_DIR, options = {}) {
  const resolvedScripts = path.resolve(String(scriptsRoot || DEFAULT_SCRIPTS_DIR));
  const resolvedOutputs = path.resolve(String(outputsRoot || DEFAULT_OUTPUTS_DIR));
  const includePrompts = options?.includePrompts !== false;
  const folderScoped = Array.isArray(options?.folders);

  if (!fs.existsSync(resolvedScripts)) {
    return {
      scriptsDir: resolvedScripts,
      outputsDir: resolvedOutputs,
      scripts: [],
      categories: [],
      folders: [],
      selectedFolders: folderScoped ? [] : undefined,
      warnings: [`Thư mục kịch bản không tồn tại: ${resolvedScripts}`]
    };
  }

  const folderInfo = listScriptFolders(resolvedScripts);
  let selectedFolders;
  let files = [];

  if (folderScoped) {
    selectedFolders = [...new Set(options.folders.map(f => normalizeFolderName(f)).filter(Boolean))];
    if (selectedFolders.length === 0) {
      return {
        scriptsDir: resolvedScripts,
        outputsDir: resolvedOutputs,
        scripts: [],
        categories: folderInfo.categories,
        folders: folderInfo.folders,
        selectedFolders: [],
        warnings: []
      };
    }
    const fileSet = new Set();
    for (const folderName of selectedFolders) {
      const collected = collectDirectJsonFilesInFolder(resolvedScripts, folderName);
      if (!collected.valid) continue;
      for (const f of collected.files) fileSet.add(f);
    }
    files = [...fileSet];
  } else {
    files = collectJsonFiles(resolvedScripts);
  }

  const scripts = [];
  const warnings = [];
  const categorySet = new Set();

  for (const file of files) {
    const rel = path.relative(resolvedScripts, file).replace(/\\/g, '/');
    const relDir = path.dirname(rel).replace(/\\/g, '/');
    const category = relDir && relDir !== '.' ? relDir : 'Gốc';
    try {
      const parsed = parseScriptFile(file, resolvedOutputs, { includePrompts });
      categorySet.add(category);
      scripts.push({
        ...parsed,
        category,
        relativePath: rel
      });
    } catch (err) {
      warnings.push(`${rel}: ${err.message}`);
    }
  }

  scripts.sort((a, b) => {
    const catCmp = a.category.localeCompare(b.category, 'vi', { numeric: true });
    if (catCmp !== 0) return catCmp;
    const epA = extractEpisodeOrder(a);
    const epB = extractEpisodeOrder(b);
    if (epA !== null && epB !== null && epA !== epB) return epB - epA;
    return b.fileName.localeCompare(a.fileName, 'vi', { numeric: true });
  });
  const categories = folderScoped
    ? folderInfo.categories
    : [...categorySet].sort((a, b) => a.localeCompare(b, 'vi', { numeric: true }));

  const result = {
    scriptsDir: resolvedScripts,
    outputsDir: resolvedOutputs,
    scripts,
    categories,
    folders: folderInfo.folders,
    warnings
  };
  if (folderScoped) result.selectedFolders = selectedFolders;
  return result;
}

const SCRIPT_SCENE_META_CACHE_MAX = 5000;
const scriptSceneMetaCache = new Map();

function normFsKey(name) {
  return process.platform === 'win32' ? String(name).toLowerCase() : String(name);
}

function extractSceneOutputFilenames(raw) {
  const detected = detectFormat(raw);
  if (!detected) return null;
  const seenIds = new Set();
  const files = [];
  for (let idx = 0; idx < detected.list.length; idx++) {
    const entry = detected.list[idx];
    const rawId = entry?.id !== undefined && entry?.id !== null && String(entry.id).trim() !== ''
      ? String(entry.id).trim()
      : `SCENE_${String(idx + 1).padStart(2, '0')}`;
    let id = rawId;
    if (seenIds.has(id)) id = `${rawId}_${idx + 1}`;
    seenIds.add(id);
    files.push(normFsKey(sanitizePathSegment(String(id), 'scene') + '.mp4'));
  }
  return files;
}

async function getCachedSceneOutputFilenames(filePath) {
  let st;
  try {
    st = await fs.promises.stat(filePath);
  } catch {
    scriptSceneMetaCache.delete(filePath);
    return null;
  }
  if (!st.isFile()) return null;
  const cached = scriptSceneMetaCache.get(filePath);
  if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
    return cached.sceneFiles;
  }
  let sceneFiles = null;
  try {
    const text = (await fs.promises.readFile(filePath, 'utf8')).replace(/^\uFEFF/, '');
    const raw = JSON.parse(text);
    sceneFiles = extractSceneOutputFilenames(raw);
  } catch {
    sceneFiles = null;
  }
  if (scriptSceneMetaCache.size >= SCRIPT_SCENE_META_CACHE_MAX) {
    const oldestKey = scriptSceneMetaCache.keys().next().value;
    if (oldestKey !== undefined) scriptSceneMetaCache.delete(oldestKey);
  }
  scriptSceneMetaCache.set(filePath, {
    mtimeMs: st.mtimeMs,
    size: st.size,
    sceneFiles
  });
  return sceneFiles;
}

async function getExistingValidMp4Set(outputDir, outputDirCache) {
  const key = normFsKey(outputDir);
  if (outputDirCache.has(key)) return outputDirCache.get(key);
  const validSet = new Set();
  try {
    const entries = await fs.promises.readdir(outputDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.mp4')) continue;
      try {
        const st = await fs.promises.stat(path.join(outputDir, entry.name));
        if (st.isFile() && st.size > 1000) validSet.add(normFsKey(entry.name));
      } catch {}
    }
  } catch {}
  outputDirCache.set(key, validSet);
  return validSet;
}

async function summarizeScriptFolders(scriptsRoot = DEFAULT_SCRIPTS_DIR, outputsRoot = DEFAULT_OUTPUTS_DIR, options = {}) {
  const resolvedScripts = path.resolve(String(scriptsRoot || DEFAULT_SCRIPTS_DIR));
  const resolvedOutputs = path.resolve(String(outputsRoot || DEFAULT_OUTPUTS_DIR));
  if (!fs.existsSync(resolvedScripts)) {
    return {
      scriptsDir: resolvedScripts,
      outputsDir: resolvedOutputs,
      stats: {}
    };
  }

  const folderNames = Array.isArray(options?.folders)
    ? [...new Set(options.folders.map(f => normalizeFolderName(f)).filter(Boolean))]
    : listScriptFolders(resolvedScripts).categories;

  const existingOutputDirs = new Set();
  try {
    const outEntries = await fs.promises.readdir(resolvedOutputs, { withFileTypes: true });
    for (const entry of outEntries) {
      if (entry.isDirectory()) existingOutputDirs.add(normFsKey(entry.name));
    }
  } catch {}

  const outputDirCache = new Map();
  const stats = {};
  let processed = 0;

  for (const folderName of folderNames) {
    const collected = collectDirectJsonFilesInFolder(resolvedScripts, folderName);
    if (!collected.valid) continue;

    let incompleteEpisodes = 0;
    let totalValidEpisodes = 0;
    let missingScenes = 0;
    let totalScenes = 0;

    for (const file of collected.files) {
      processed++;
      if (processed % 16 === 0) {
        await new Promise(resolve => setImmediate(resolve));
      }
      const sceneFiles = await getCachedSceneOutputFilenames(file);
      if (!sceneFiles) continue;

      totalValidEpisodes++;
      totalScenes += sceneFiles.length;

      const outDir = scriptOutputDir(resolvedOutputs, file);
      const outKey = normFsKey(path.basename(outDir));
      if (!existingOutputDirs.has(outKey)) {
        incompleteEpisodes++;
        missingScenes += sceneFiles.length;
        continue;
      }

      const mp4Set = await getExistingValidMp4Set(outDir, outputDirCache);
      let fileMissing = 0;
      for (const expectedName of sceneFiles) {
        if (!mp4Set.has(expectedName)) fileMissing++;
      }
      if (fileMissing > 0) {
        incompleteEpisodes++;
        missingScenes += fileMissing;
      }
    }

    stats[folderName] = {
      incompleteEpisodes,
      totalValidEpisodes,
      missingScenes,
      totalScenes
    };
  }

  return {
    scriptsDir: resolvedScripts,
    outputsDir: resolvedOutputs,
    stats
  };
}

module.exports = {
  DEFAULT_SCRIPTS_DIR,
  DEFAULT_OUTPUTS_DIR,
  sanitizePathSegment,
  scriptOutputDir,
  sceneOutputFile,
  buildGeminiVideoPrompt,
  buildExtendShotsPrompt,
  softenGeminiVideoPrompt,
  listScriptFolders,
  summarizeScriptFolders,
  parseScriptFile,
  scanScriptsDirectory
};

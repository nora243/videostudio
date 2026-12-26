#!/usr/bin/env node
/**
 * Meta Ads Manager Automated Draft Campaign Builder (Playwright + VideoStudio Browser Profiles)
 *
 * Usage:
 *   node scripts/fb-ads-builder.cjs --config examples/fb-ads-campaign.bms.example.json
 *   node scripts/fb-ads-builder.cjs --config my-campaign.json --shots ./tmp/fb-shots
 *
 * Safety:
 *   - STRICTLY creates Drafts ("Bản nháp") only. NEVER clicks "Đăng" (Publish).
 *   - Uploads videos 1-by-1 (< 50 MB per CDP file transfer) and skips videos already in the Ad Account library.
 *   - Encodes 2026 Meta Ads Manager Vietnamese UI selectors (nested "Một vị trí -> Trang web",
 *     Browser Add-on "Không thêm", Advantage+ Audience suggestions, Creative Wizard, and Trash-can video swap).
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');

const WORKSPACE = path.resolve(__dirname, '..');
const { chromium } = require(path.join(WORKSPACE, 'node_modules', 'playwright-core'));
const { portForDirectory, hasBrowserProcessForDirectory, verifyBrowserDirectory } = require(path.join(WORKSPACE, 'src', 'browser-profile-connection.cjs'));

function parseArgs(argv) {
  const out = {};
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--config' || a === '-c') out.config = argv[++i];
    else if (a === '--shots') out.shots = argv[++i];
    else if (a === '--help' || a === '-h') out.help = true;
  }
  return out;
}

function log(msg) {
  console.log(`[${new Date().toISOString().slice(11, 19)}] ${msg}`);
}

function findBrowser() {
  const candidates = [
    [process.env.PROGRAMFILES, 'Google/Chrome/Application/chrome.exe'],
    [process.env.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe'],
    [process.env['PROGRAMFILES(X86)'], 'Microsoft/Edge/Application/msedge.exe'],
    [process.env.PROGRAMFILES, 'Microsoft/Edge/Application/msedge.exe']
  ];
  return candidates.map(([base, tail]) => base && path.join(base, tail)).find(p => p && fs.existsSync(p));
}

function resolveProfileDir(profileIdentifier) {
  const profilesFile = path.join(process.env.APPDATA, 'video-studio', 'workspace', 'browser-profiles.json');
  if (!fs.existsSync(profilesFile)) throw new Error('Không tìm thấy file browser-profiles.json tại: ' + profilesFile);
  const data = JSON.parse(fs.readFileSync(profilesFile, 'utf8'));
  const needle = String(profileIdentifier || '').trim().toLowerCase();
  const match = (data.profiles || []).find(p =>
    String(p.id || '').toLowerCase() === needle ||
    String(p.name || '').toLowerCase() === needle ||
    String(p.email || '').toLowerCase() === needle
  );
  if (!match) throw new Error(`Không tìm thấy profile "${profileIdentifier}" trong browser-profiles.json.`);
  return {
    id: match.id,
    name: match.name,
    dir: path.join(process.env.APPDATA, 'video-studio', 'workspace', 'browser-profiles', match.id)
  };
}

function listRunningBrowserCommands() {
  try {
    const command = "Get-CimInstance Win32_Process -Filter \"name = 'chrome.exe' or name = 'msedge.exe'\" | Where-Object { $_.CommandLine -notlike '*--type=*' } | Select-Object -ExpandProperty CommandLine | ConvertTo-Json -Compress";
    const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', command], { encoding: 'utf8', timeout: 8000, windowsHide: true });
    if (!out.trim()) return [];
    const values = JSON.parse(out);
    return (Array.isArray(values) ? values : [values]).filter(Boolean);
  } catch {
    return [];
  }
}

async function connectProfile(profileDir, profileName) {
  const executable = findBrowser();
  if (!executable) throw new Error('Không tìm thấy Chrome/Edge trên máy.');
  const rejected = new Set();
  const attach = async endpoint => {
    if (rejected.has(endpoint)) throw new Error('Endpoint rejected');
    const c = await chromium.connectOverCDP(endpoint, { timeout: 5000 });
    try { await verifyBrowserDirectory(c, profileDir); }
    catch (e) { rejected.add(endpoint); await c.close().catch(() => {}); throw e; }
    return c;
  };
  const fromPortFile = async () => {
    const port = Number(fs.readFileSync(path.join(profileDir, 'DevToolsActivePort'), 'utf8').trim().split(/\r?\n/)[0]);
    return attach('http://127.0.0.1:' + port);
  };
  try { return await fromPortFile(); } catch {}
  const commands = listRunningBrowserCommands();
  const runningPort = portForDirectory(commands, profileDir);
  if (runningPort) { try { return await attach('http://127.0.0.1:' + runningPort); } catch {} }
  if (hasBrowserProcessForDirectory(commands, profileDir)) {
    throw new Error(`Profile "${profileName}" đang mở bằng Chrome thường (không có cổng debug). Hãy đóng cửa sổ Chrome của profile này rồi chạy lại.`);
  }
  try { fs.unlinkSync(path.join(profileDir, 'DevToolsActivePort')); } catch {}
  const child = spawn(executable, [
    `--user-data-dir=${profileDir}`,
    '--remote-debugging-port=0',
    '--remote-debugging-address=127.0.0.1',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-blink-features=AutomationControlled',
    '--window-size=1440,960',
    'about:blank'
  ], { detached: true, stdio: 'ignore' });
  let launchErr;
  child.on('error', e => { launchErr = e; });
  child.unref();
  for (let i = 0; i < 60; i++) {
    if (launchErr) throw launchErr;
    try { return await fromPortFile(); } catch { await new Promise(r => setTimeout(r, 500)); }
  }
  throw new Error('Không thể kết nối CDP tới Chrome sau 30 giây.');
}

async function scrollMid(page, y) {
  await page.evaluate(top => {
    const cands = [...document.querySelectorAll('div')].filter(d => d.scrollHeight > d.clientHeight + 200 && d.clientWidth > 320 && d.clientWidth < 1050);
    cands.sort((a, b) => b.scrollHeight - a.scrollHeight);
    if (cands[0]) cands[0].scrollTop = top;
  }, y);
  await page.waitForTimeout(800);
}

async function replaceInput(page, locator, value) {
  await locator.scrollIntoViewIfNeeded().catch(() => {});
  await locator.click();
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Backspace');
  await locator.fill(String(value));
  await page.keyboard.press('Tab');
  await page.waitForTimeout(500);
}

async function setCta(page, targetCta = 'Đăng ký ngay') {
  const ctaCombo = page.locator('[role="combobox"]').filter({ hasText: /Xem chi tiết|Tìm hiểu thêm|Đăng ký|Mua ngay|Nhận báo giá|Gửi tin nhắn/i }).last();
  await ctaCombo.scrollIntoViewIfNeeded().catch(() => {});
  await page.waitForTimeout(400);
  if (!(await ctaCombo.isVisible().catch(() => false))) return;
  const cur = (await ctaCombo.innerText().catch(() => '')).trim();
  if (cur.toLowerCase().startsWith(targetCta.toLowerCase())) return;
  await ctaCombo.click();
  await page.waitForTimeout(1000);
  const picked = await page.evaluate(wanted => {
    const els = [...document.querySelectorAll('[role="option"], [role="menuitemradio"], [role="menuitem"], label, span, div')];
    const match = els.find(e => {
      const t = (e.innerText || '').trim();
      return (t.toLowerCase() === wanted.toLowerCase() || (wanted === 'Đăng ký' && /^Đăng ký( ngay)?$/i.test(t))) &&
        e.children.length <= 2 && e.getBoundingClientRect().x > 310 && e.getBoundingClientRect().x < 680;
    });
    if (!match) return null;
    match.scrollIntoView({ block: 'center' });
    return match.innerText.trim();
  }, targetCta);
  await page.waitForTimeout(400);
  if (picked) {
    const r = await page.evaluate(txt => {
      const els = [...document.querySelectorAll('[role="option"], [role="menuitemradio"], [role="menuitem"], label, span, div')];
      const m = els.find(e => (e.innerText || '').trim() === txt && e.children.length <= 2 && e.getBoundingClientRect().height > 12 && e.getBoundingClientRect().height < 60 && e.getBoundingClientRect().y > 80 && e.getBoundingClientRect().y < 900);
      return m ? m.getBoundingClientRect() : null;
    }, picked);
    if (r) {
      await page.mouse.click(r.x + 25, r.y + r.height / 2);
      await page.waitForTimeout(700);
      log(`  CTA -> ${picked}`);
      return;
    }
  }
  await page.keyboard.press('Escape').catch(() => {});
}

async function setUtm(page, utm) {
  if (!utm) return;
  await scrollMid(page, 99999);
  await page.waitForTimeout(700);
  await page.evaluate(() => {
    const inp = document.querySelector('input[placeholder="key1=value1&key2=value2"]');
    if (inp) inp.scrollIntoView({ block: 'center' });
  });
  await page.waitForTimeout(500);
  const utmInput = page.locator('input[placeholder="key1=value1&key2=value2"]').first();
  if (await utmInput.isVisible().catch(() => false)) {
    await replaceInput(page, utmInput, utm);
  }
}

async function fillMainPageCopy(page, ad) {
  await scrollMid(page, 3150);
  if (ad.primaryText) {
    const pBox = page.locator('[aria-label="Văn bản chính"]').first();
    await pBox.scrollIntoViewIfNeeded().catch(() => {});
    await pBox.click();
    await page.keyboard.press('Control+A');
    await page.keyboard.press('Backspace');
    await page.keyboard.insertText(ad.primaryText);
    await page.waitForTimeout(500);
  }
  if (ad.headline) {
    const hBox = page.locator('input[placeholder="Đặt tiêu đề ngắn gọn"]').first();
    await replaceInput(page, hBox, ad.headline);
  }
  if (ad.description) {
    const dBox = page.locator('textarea').first();
    await replaceInput(page, dBox, ad.description);
  }
  await setCta(page, ad.cta || 'Đăng ký ngay');
}

async function openVideoModal(page, clearExisting = false) {
  if (clearExisting) {
    await scrollMid(page, 2400);
    await page.waitForTimeout(800);
    await page.evaluate(() => {
      const cands = [...document.querySelectorAll('div, span')].filter(e => /^File phương tiện(\s*[·∙•]\s*Bắt buộc)?$/i.test((e.innerText || '').trim()) && e.children.length <= 3 && e.getBoundingClientRect().width > 50);
      const lbl = cands[cands.length - 1];
      if (lbl) lbl.scrollIntoView({ block: 'center' });
    });
    await page.waitForTimeout(800);
    const trashHit = await page.evaluate(() => {
      const cands = [...document.querySelectorAll('div, span')].filter(e => /^File phương tiện(\s*[·∙•]\s*Bắt buộc)?$/i.test((e.innerText || '').trim()) && e.children.length <= 3 && e.getBoundingClientRect().width > 50);
      const lbl = cands[cands.length - 1];
      if (!lbl) return null;
      const lr = lbl.getBoundingClientRect();
      const y = lr.y + lr.height / 2;
      for (let dx = 380; dx >= 260; dx -= 15) {
        const el = document.elementFromPoint(lr.x + dx, y);
        const btn = el?.closest('button, [role="button"], [tabindex="0"]');
        if (btn) {
          const r = btn.getBoundingClientRect();
          if (r.width >= 16 && r.width <= 70 && r.height >= 16 && r.height <= 70) {
            return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
          }
        }
      }
      return { x: lr.x + 355, y };
    });
    if (trashHit) {
      await page.mouse.click(trashHit.x, trashHit.y);
      await page.waitForTimeout(2000);
      const confirmDel = page.locator('[role="dialog"]').last().locator('button, [role="button"]').filter({ hasText: /^Xóa$|^Xác nhận$|^Delete$/i }).last();
      if (await confirmDel.isVisible().catch(() => false)) {
        await confirmDel.click();
        await page.waitForTimeout(1500);
      }
    }
  } else {
    await scrollMid(page, 2100);
  }

  const setupBtn = page.locator('button, [role="button"]').filter({ hasText: /^Thêm file phương tiện$|^Thiết lập nội dung$/i }).first();
  await setupBtn.scrollIntoViewIfNeeded().catch(() => {});
  await page.waitForTimeout(500);
  await setupBtn.click();
  await page.waitForTimeout(1300);

  const vPos = await page.evaluate(() => {
    const els = [...document.querySelectorAll('[role="menuitem"], [role="option"], [role="button"], div, span')];
    for (const e of els) {
      const t = (e.innerText || '').trim();
      const r = e.getBoundingClientRect();
      if (/^Thêm video$|^Quảng cáo video$/i.test(t) && r.width > 50 && r.height > 15 && r.height < 60 && r.y > 50) {
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      }
    }
    return null;
  });
  if (!vPos) throw new Error('Không tìm thấy tùy chọn "Quảng cáo video" / "Thêm video".');
  await page.mouse.click(vPos.x, vPos.y);
  await page.waitForTimeout(3000);
}

async function ensureVideosUploaded(page, videoPaths) {
  const dlg = page.locator('[role="dialog"]').last();
  for (const vp of videoPaths) {
    if (!fs.existsSync(vp)) throw new Error('Không tìm thấy file video: ' + vp);
    const fname = path.basename(vp);
    const prefix = fname.slice(0, Math.min(14, fname.length - 4));
    const libText = await dlg.innerText().catch(() => '');
    if (libText.toLowerCase().includes(prefix.toLowerCase())) {
      log(`  Video đã có trong thư viện tài khoản: ${fname}`);
      continue;
    }
    const upBtn = dlg.locator('button, [role="button"]').filter({ hasText: /Tải lên|Upload/i }).first();
    const [fc] = await Promise.all([
      page.waitForEvent('filechooser', { timeout: 15000 }),
      upBtn.click()
    ]);
    log(`  Đang tải lên thư viện (1-by-1 < 50MB): ${fname}...`);
    await fc.setFiles(vp);
    for (let i = 0; i < 75; i++) {
      await page.waitForTimeout(2000);
      const t = await page.locator('[role="dialog"]').last().innerText().catch(() => '');
      const busy = /Đang tải lên|Uploading|\b\d{1,2}%|Đang xử lý/i.test(t);
      if (t.toLowerCase().includes(prefix.toLowerCase()) && !busy && i >= 3) {
        await page.waitForTimeout(2000);
        break;
      }
    }
  }
}

async function pickVideoAndFinishWizard(page, videoPath) {
  const fname = path.basename(videoPath);
  const prefix = fname.slice(0, Math.min(14, fname.length - 4)).toLowerCase();

  // Clear any auto-selected tiles so only target video is chosen
  const dlg = page.locator('[role="dialog"]').last();
  await page.mouse.move(10, 10);
  await page.waitForTimeout(400);

  // If multiple auto-selected after upload, deselect any non-matching tiles
  const selText = await dlg.innerText().catch(() => '');
  const mSel = selText.match(/Đã chọn\s*(\d+)\/10/i);
  if (mSel && Number(mSel[1]) > 0) {
    // Reopen dialog cleanly? Simpler: click tile if 0 selected, or uncheck others
    const tiles = await page.evaluate(() => {
      const els = [...document.querySelectorAll('[role="dialog"] *')].filter(e => /\.mp4|\.\.\.$/i.test((e.innerText || '').trim()) && e.children.length === 0 && e.getBoundingClientRect().width > 40 && e.getBoundingClientRect().y < 520);
      return els.map(e => ({ t: e.innerText.trim().toLowerCase(), r: e.getBoundingClientRect() }));
    });
    // Check if target is already the sole selected item
    if (Number(mSel[1]) > 1) {
      for (const tile of tiles) {
        if (!tile.t.startsWith(prefix)) {
          await page.mouse.click(tile.r.x + 50, tile.r.y - 90);
          await page.waitForTimeout(400);
          await page.mouse.move(10, 10);
        }
      }
    }
  }

  // Click target video tile if not selected
  const afterTxt = await dlg.innerText().catch(() => '');
  if (/Đã chọn\s*0\/10/i.test(afterTxt)) {
    const tilePos = await page.evaluate(pref => {
      const els = [...document.querySelectorAll('[role="dialog"] *')].filter(e => (e.innerText || '').trim().toLowerCase().startsWith(pref) && e.getBoundingClientRect().width > 40 && e.getBoundingClientRect().y < 520);
      if (els[0]) { const r = els[0].getBoundingClientRect(); return { x: r.x + 50, y: r.y - 90 }; }
      return null;
    }, prefix);
    if (!tilePos) throw new Error('Không tìm thấy thẻ video trong thư viện: ' + fname);
    await page.mouse.click(tilePos.x, tilePos.y);
    await page.waitForTimeout(1200);
  }

  // Step through wizard until Xong!
  for (let step = 0; step < 10; step++) {
    const curDlg = page.locator('[role="dialog"]').last();
    if (!(await curDlg.isVisible().catch(() => false))) break;
    const doneBtn = curDlg.locator('button, [role="button"]').filter({ hasText: /^Xong$/ }).last();
    if (await doneBtn.isVisible().catch(() => false) && (await doneBtn.getAttribute('aria-disabled').catch(() => null)) !== 'true') {
      await doneBtn.click();
      await page.waitForTimeout(4000);
      log(`  Đã gắn xong video: ${fname}`);
      return;
    }
    const nextBtn = curDlg.locator('button, [role="button"]').filter({ hasText: /^Tiếp$/ }).last();
    if (await nextBtn.isVisible().catch(() => false) && (await nextBtn.getAttribute('aria-disabled').catch(() => null)) !== 'true') {
      await nextBtn.click();
      await page.waitForTimeout(2000);
    } else break;
  }
}

async function duplicateCurrentAd(page) {
  const prevUrl = page.url();
  await page.mouse.click(1408, 22);
  await page.waitForTimeout(1200);
  const quickDup = page.locator('[role="menuitem"], [role="option"], [role="button"], span, div').filter({ hasText: /^Nhân bản nhanh$/i }).first();
  if (await quickDup.isVisible().catch(() => false)) {
    await quickDup.click();
  } else {
    const normDup = page.locator('[role="menuitem"], [role="option"], [role="button"], span, div').filter({ hasText: /^Nhân bản$/i }).first();
    await normDup.click();
    await page.waitForTimeout(2000);
    const confirmBtn = page.locator('[role="dialog"]').last().locator('button, [role="button"]').filter({ hasText: /^Nhân bản$/i }).last();
    if (await confirmBtn.isVisible().catch(() => false)) await confirmBtn.click();
  }
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(1000);
    if (page.url() !== prevUrl) break;
  }
  await page.waitForTimeout(3500);
}

async function run() {
  const args = parseArgs(process.argv);
  if (args.help || !args.config) {
    console.log('Usage: node scripts/fb-ads-builder.cjs --config <path-to-campaign.json> [--shots <dir>]');
    process.exit(args.help ? 0 : 1);
  }

  const configPath = path.resolve(args.config);
  const configDir = path.dirname(configPath);
  const cfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const shotDir = args.shots ? path.resolve(args.shots) : path.join(WORKSPACE, 'output', 'fb-ads-draft-previews');
  fs.mkdirSync(shotDir, { recursive: true });

  const resolveMedia = p => path.isAbsolute(p) ? p : path.resolve(configDir, p);
  const ads = (cfg.ads || []).map(a => ({ ...a, videoPath: resolveMedia(a.videoPath) }));
  if (ads.length === 0) throw new Error('File JSON phải có ít nhất 1 quảng cáo trong mảng "ads".');
  for (const a of ads) {
    if (!fs.existsSync(a.videoPath)) throw new Error('Không tìm thấy file video: ' + a.videoPath);
  }

  const profile = resolveProfileDir(cfg.profile);
  log(`Kết nối profile "${profile.name}" (${profile.id})...`);
  const browser = await connectProfile(profile.dir, profile.name);
  const ctx = browser.contexts()[0];
  const page = await ctx.newPage();
  await page.setViewportSize({ width: 1440, height: 960 });

  // === 1. CREATE NEW DRAFT CAMPAIGN ===
  const baseUrl = `https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${cfg.adAccountId}&business_id=${cfg.businessId}`;
  log(`Mở Trình quản lý quảng cáo: ${baseUrl}`);
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(7000);

  log(`Tạo chiến dịch mới (Mục tiêu: ${cfg.campaign.objective || 'Khách hàng tiềm năng'})...`);
  await page.locator('[role="button"], button').filter({ hasText: /^Tạo$/ }).first().click();
  await page.waitForTimeout(2500);
  const createDlg = page.locator('[role="dialog"]').last();
  await createDlg.getByText(cfg.campaign.objective || 'Khách hàng tiềm năng', { exact: true }).first().click();
  await page.waitForTimeout(1200);
  await createDlg.getByRole('button', { name: /Tiếp tục|Continue/i }).first().click();
  await page.waitForTimeout(3000);

  // Handle optional "Manual vs Tailored" modal if shown
  const setupDlg = page.locator('[role="dialog"]').last();
  if (await setupDlg.isVisible().catch(() => false)) {
    const manualOpt = setupDlg.getByText(/Chiến dịch thủ công|Manual/i).first();
    if (await manualOpt.isVisible().catch(() => false)) { await manualOpt.click(); await page.waitForTimeout(800); }
    const cont2 = setupDlg.getByRole('button', { name: /Tiếp tục|Continue/i }).first();
    if (await cont2.isVisible().catch(() => false)) { await cont2.click(); await page.waitForTimeout(4500); }
  } else {
    await page.waitForTimeout(3500);
  }

  const idsMatch = page.url();
  const campId = (idsMatch.match(/selected_campaign_ids=(\d+)/) || [])[1] || '';
  const adsetId = (idsMatch.match(/selected_adset_ids=(\d+)/) || [])[1] || '';
  const ad1Id = (idsMatch.match(/selected_ad_ids=(\d+)/) || [])[1] || '';
  log(`Đã khởi tạo Draft IDs -> Campaign=${campId} | AdSet=${adsetId} | Ad1=${ad1Id}`);

  // Set Campaign Name & Daily Budget
  await replaceInput(page, page.locator('input[placeholder*="tên chiến dịch" i]').first(), cfg.campaign.name);
  await replaceInput(page, page.locator('input[placeholder*="số tiền" i]').first(), String(cfg.campaign.dailyBudgetVnd || 200000));
  log(`Đã lưu Chiến dịch: "${cfg.campaign.name}" | Ngân sách: ${cfg.campaign.dailyBudgetVnd} VND/ngày`);
  await page.screenshot({ path: path.join(shotDir, '01-campaign.png') });

  // === 2. CONFIGURE AD SET ===
  await page.getByRole('button', { name: /^Tiếp$/ }).first().click();
  await page.waitForTimeout(4500);
  await replaceInput(page, page.locator('input[placeholder*="tên nhóm quảng cáo" i]').first(), cfg.adSet.name);

  // Switch Conversion Location -> Một vị trí -> Trang web
  const locDropdown = page.locator('[role="combobox"], [role="button"]').filter({ hasText: /Trang web và mẫu phản hồi tức thì/i }).first();
  if (await locDropdown.isVisible().catch(() => false)) {
    await locDropdown.click();
    await page.waitForTimeout(1200);
    const singleLoc = page.getByText('Một vị trí', { exact: true }).first();
    if (await singleLoc.isVisible().catch(() => false)) { await singleLoc.click(); await page.waitForTimeout(1200); }
    const webPos = await page.evaluate(() => {
      const els = [...document.querySelectorAll('span, div, label')].filter(e => /^Trang web$/i.test((e.innerText || '').trim()));
      const vis = els.map(e => ({ r: e.getBoundingClientRect() })).filter(x => x.r.width > 20 && x.r.y > 500 && x.r.y < 880);
      return vis[0]?.r || null;
    });
    if (webPos) {
      await page.mouse.click(webPos.x + 20, webPos.y + webPos.height / 2);
      await page.waitForTimeout(2500);
      log('Đã chọn Vị trí chuyển đổi thuần: Trang web');
    }
  }

  // Select Dataset (Pixel ID)
  if (cfg.adSet.datasetId) {
    const dsDropdown = page.locator('[role="combobox"], [role="button"]').filter({ hasText: /Chọn một tập dữ liệu/i }).first();
    if (await dsDropdown.isVisible().catch(() => false)) {
      await dsDropdown.click();
      await page.waitForTimeout(1800);
      const dsRect = await page.evaluate(dsId => {
        const items = [...document.querySelectorAll('[role="option"], [role="menuitemradio"], [role="menuitem"], [role="button"], li, div')];
        const m = items.find(e => (e.innerText || '').includes(dsId) && (e.innerText || '').length < 180 && e.getBoundingClientRect().width > 120 && e.getBoundingClientRect().height > 20 && e.getBoundingClientRect().height < 120);
        return m ? m.getBoundingClientRect() : null;
      }, String(cfg.adSet.datasetId));
      if (dsRect) {
        await page.mouse.click(dsRect.x + 50, dsRect.y + dsRect.height / 2);
        await page.waitForTimeout(2500);
        log(`Đã gắn Tập dữ liệu Pixel: ${cfg.adSet.datasetId}`);
      }
    }
  }

  // Select Conversion Event
  if (cfg.adSet.conversionEvent) {
    await scrollMid(page, 280);
    const evBox = await page.evaluate(() => {
      const lbl = [...document.querySelectorAll('div, span')].find(e => /^\*?\s*Sự kiện chuyển đổi$/i.test((e.innerText || '').trim()) && e.getBoundingClientRect().width > 0);
      if (!lbl) return null;
      const box = lbl.getBoundingClientRect();
      const combos = [...document.querySelectorAll('[role="combobox"], [role="button"]')].map(c => ({ r: c.getBoundingClientRect(), t: (c.innerText || '').trim() })).filter(c => c.r.y > box.y && c.r.y < box.y + 160 && c.r.width > 180);
      return combos[0] ? { x: combos[0].r.x + combos[0].r.width / 2, y: combos[0].r.y + combos[0].r.height / 2, text: combos[0].t } : null;
    });
    if (evBox && !evBox.text.toLowerCase().includes(cfg.adSet.conversionEvent.toLowerCase())) {
      await page.mouse.click(evBox.x, evBox.y);
      await page.waitForTimeout(1800);
      const pick = await page.evaluate(evName => {
        const m = [...document.querySelectorAll('[role="option"], [role="menuitemradio"], [role="menuitem"], [role="button"]')].find(e => (e.innerText || '').trim().toLowerCase().startsWith(evName.toLowerCase()) && e.getBoundingClientRect().width > 120);
        return m ? m.getBoundingClientRect() : null;
      }, cfg.adSet.conversionEvent);
      if (pick) {
        await page.mouse.click(pick.x + 50, pick.y + pick.height / 2);
        await page.waitForTimeout(2000);
        log(`Đã chọn Sự kiện chuyển đổi: ${cfg.adSet.conversionEvent}`);
      }
    }
  }

  // Audience: Detailed targeting suggestions
  if (Array.isArray(cfg.adSet.interestKeywords) && cfg.adSet.interestKeywords.length > 0) {
    await scrollMid(page, 2100);
    const showSugg = page.getByText('Hiển thị gợi ý', { exact: false }).first();
    if (await showSugg.isVisible().catch(() => false)) { await showSugg.click(); await page.waitForTimeout(1000); }
    const dtRow = page.locator('[role="button"]').filter({ hasText: /Nhắm mục tiêu chi tiết/i }).first();
    if (await dtRow.isVisible().catch(() => false)) {
      await dtRow.click();
      await page.waitForTimeout(1000);
      const dtInput = page.locator('input[placeholder*="nhân khẩu học" i]').first();
      if (await dtInput.isVisible().catch(() => false)) {
        for (const kw of cfg.adSet.interestKeywords) {
          await dtInput.click();
          await dtInput.fill(kw);
          await page.waitForTimeout(2000);
          await page.keyboard.press('ArrowDown');
          await page.waitForTimeout(350);
          await page.keyboard.press('Enter');
          await page.waitForTimeout(800);
          log(`  + Gợi ý đối tượng: ${kw}`);
        }
      }
    }
  }
  await page.screenshot({ path: path.join(shotDir, '02-adset.png') });

  // === 3. CONFIGURE AD 1 (AND UPLOAD ALL VIDEOS TO ACCOUNT LIBRARY) ===
  await page.getByRole('button', { name: /^Tiếp$/ }).first().click();
  await page.waitForTimeout(5500);

  const createdAds = [];
  for (let i = 0; i < ads.length; i++) {
    const ad = ads[i];
    if (i > 0) {
      log(`Nhân bản tạo Quảng cáo ${i + 1}/${ads.length}: ${ad.name}...`);
      await duplicateCurrentAd(page);
    }
    const curAdId = (page.url().match(/selected_ad_ids=(\d+)/) || [])[1] || '';
    log(`=== Cấu hình Ad ${i + 1}/${ads.length}: ${ad.name} (ID=${curAdId}) ===`);

    await scrollMid(page, 0);
    await replaceInput(page, page.locator('input[placeholder*="tên quảng cáo" i]').first(), ad.name);

    if (i === 0) {
      // Set Website URL, Display Link, and disable Browser Add-on Instant Form ("Không thêm")
      const urlInput = page.locator('input[placeholder*="Nhập URL của đích đến" i]').first();
      await replaceInput(page, urlInput, ad.websiteUrl || cfg.defaults.websiteUrl);
      const dispLink = page.locator('input[placeholder*="Nhập liên kết để hiển thị" i]').first();
      if (ad.displayLink || cfg.defaults.displayLink) {
        await replaceInput(page, dispLink, ad.displayLink || cfg.defaults.displayLink);
      }
      await scrollMid(page, 1750);
      const noneRadio = page.locator('input[type="radio"][value="none"]').first();
      if (await noneRadio.isVisible().catch(() => false)) {
        await noneRadio.click({ force: true });
        await page.waitForTimeout(1800);
        log('  Tiện ích bổ sung trình duyệt -> Không thêm');
      }
    }

    // Attach / Swap Video
    await openVideoModal(page, i > 0);
    if (i === 0) {
      await ensureVideosUploaded(page, ads.map(x => x.videoPath));
    }
    await pickVideoAndFinishWizard(page, ad.videoPath);

    // Fill Primary Text, Headline, Description, CTA
    await fillMainPageCopy(page, ad);

    // Set UTM Parameters
    await setUtm(page, ad.utm);

    await scrollMid(page, 0);
    await page.waitForTimeout(2000);
    await page.screenshot({ path: path.join(shotDir, `03-ad-${i + 1}.png`) });
    createdAds.push({ index: i + 1, id: curAdId, name: ad.name, video: path.basename(ad.videoPath), utm: ad.utm });
  }

  const summary = {
    status: 'DRAFT_SAVED_NO_PUBLISH',
    profile: profile.name,
    adAccountId: cfg.adAccountId,
    businessId: cfg.businessId,
    campaignId: campId,
    adSetId: adsetId,
    editorUrl: `https://adsmanager.facebook.com/adsmanager/manage/campaigns/edit/standalone?act=${cfg.adAccountId}&business_id=${cfg.businessId}&treenav=true&selected_campaign_ids=${campId}`,
    ads: createdAds,
    screenshotsDir: shotDir
  };
  console.log('\n=== FACEBOOK ADS DRAFT CREATED ===\n' + JSON.stringify(summary, null, 2));
  await browser.close();
}

run().catch(err => {
  console.error('FB ADS BUILDER ERROR:', err.stack || err.message);
  process.exit(1);
});

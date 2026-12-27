// 生成应用图标（使用系统 Chrome + playwright-core 截图 SVG）
const { chromium } = require('playwright-core');
const fs = require('fs');
const path = require('path');
const RES = path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'res');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';

const svgIcon = (shape = 'rect', bg = true) => `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 108 108" width="100%" height="100%">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#3B82F6"/><stop offset="0.55" stop-color="#2563EB"/><stop offset="1" stop-color="#1E40AF"/>
    </linearGradient>
  </defs>
  ${bg ? (shape === 'circle'
      ? `<circle cx="54" cy="54" r="54" fill="url(#bg)"/>`
      : `<rect width="108" height="108" rx="25" fill="url(#bg)"/>`) : ''}
  ${bg ? `<circle cx="88" cy="18" r="30" fill="#ffffff" opacity="0.10"/><circle cx="14" cy="98" r="28" fill="#ffffff" opacity="0.08"/>` : ''}
  <g fill="#ffffff">
    <rect x="45.2" y="25" width="17.6" height="58" rx="5.2"/>
    <rect x="25" y="45.2" width="58" height="17.6" rx="5.2"/>
  </g>
  <path d="M31 88.5c7.5-2.2 15-1.5 23 1.6 8-3.1 15.5-3.8 23-1.6" fill="none" stroke="#ffffff" stroke-opacity="0.85" stroke-width="3.6" stroke-linecap="round"/>
</svg>`;

const svgSplash = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 108 192" width="100%" height="100%">
  <rect width="108" height="192" fill="#F5F7FA"/>
  <g transform="translate(14,42) scale(0.74)">
    <defs><linearGradient id="b" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3B82F6"/><stop offset="1" stop-color="#1E40AF"/></linearGradient></defs>
    <rect width="108" height="108" rx="25" fill="url(#b)"/>
    <g fill="#fff"><rect x="45.2" y="25" width="17.6" height="58" rx="5.2"/><rect x="25" y="45.2" width="58" height="17.6" rx="5.2"/></g>
  </g>
  <text x="54" y="140" text-anchor="middle" font-family="Microsoft YaHei, PingFang SC, sans-serif" font-size="11" font-weight="700" fill="#1E293B">医考智练</text>
  <text x="54" y="154" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="5" letter-spacing="1.2" fill="#64748B">MEDEXAM</text>
</svg>`;

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--force-device-scale-factor=1'] });
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  async function shot(svg, size, out, transparent = false, w = size, h = size) {
    await page.setViewportSize({ width: w, height: h });
    await page.setContent(`<html><body style="margin:0;background:transparent;overflow:hidden"><div style="width:${w}px;height:${h}px">${svg}</div></body></html>`);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    await page.screenshot({ path: out, omitBackground: transparent, clip: { x: 0, y: 0, width: w, height: h } });
    console.log('written', path.relative(RES, out), w, h);
  }
  const dens = [['mdpi', 48, 108], ['hdpi', 72, 162], ['xhdpi', 96, 216], ['xxhdpi', 144, 324], ['xxxhdpi', 192, 432]];
  for (const [d, leg, fg] of dens) {
    await shot(svgIcon('rect', true), leg, path.join(RES, `mipmap-${d}`, 'ic_launcher.png'));
    await shot(svgIcon('circle', true), leg, path.join(RES, `mipmap-${d}`, 'ic_launcher_round.png'));
    await shot(svgIcon('rect', false), fg, path.join(RES, `mipmap-${d}`, 'ic_launcher_foreground.png'), true);
  }
  // splash images
  const splashes = fs.readdirSync(RES).filter(d => d.startsWith('drawable') && fs.existsSync(path.join(RES, d, 'splash.png')));
  for (const d of splashes) {
    const target = path.join(RES, d, 'splash.png');
    const buf = fs.readFileSync(target); const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
    await shot(svgSplash, 0, target, false, w, h);
  }
  await browser.close();
})();

import { createCanvas, loadImage, registerFont, isCanvasAvailable } from './canvas.js';
import { isMainThread, runCanvasTask } from './canvasWorkerHost.js';
import path from 'path';
import fs from 'fs';

const CARD_WIDTH = 864;
const CARD_HEIGHT = 1080;
const TEMPLATE_V2_PATH = path.resolve('assets/intro_card_template_v2.jpg');
const TEMPLATE_FALLBACK_PATH = path.resolve('assets/intro_card_template.jpg');

const FONT_REGISTRATIONS = [
  { file: 'assets/Cinzel-Bold.ttf', family: 'Cinzel', weight: 'bold' },
  { file: 'assets/Roboto-Bold.ttf', family: 'Roboto', weight: 'bold' },
  { file: 'assets/Roboto-Regular.ttf', family: 'Roboto', weight: 'normal' },
  { file: 'assets/NotoSans-Bold.ttf', family: 'NotoSans', weight: 'bold' },
  { file: 'assets/NotoSans-Regular.ttf', family: 'NotoSans', weight: 'normal' },
  { file: 'assets/NotoSansCJK-Regular.otf', family: 'NotoSansCJK', weight: 'normal' }
];

for (const f of FONT_REGISTRATIONS) {
  const full = path.resolve(f.file);
  if (fs.existsSync(full)) {
    try {
      registerFont(full, { family: f.family, weight: f.weight });
    } catch {}
  }
}

let cachedTemplateImg = null;
async function getIntroTemplateImage() {
  if (cachedTemplateImg) return cachedTemplateImg;
  const chosen = fs.existsSync(TEMPLATE_V2_PATH)
    ? TEMPLATE_V2_PATH
    : (fs.existsSync(TEMPLATE_FALLBACK_PATH) ? TEMPLATE_FALLBACK_PATH : null);
  if (!chosen) return null;
  cachedTemplateImg = await loadImage(chosen);
  return cachedTemplateImg;
}

async function fetchImageSafe(url) {
  if (!url || typeof url !== 'string') return null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(url, { signal: controller.signal }).catch(() => null);
    clearTimeout(timer);
    if (!res || !res.ok) return null;
    const arrBuf = await res.arrayBuffer();
    return await loadImage(Buffer.from(arrBuf));
  } catch {
    return null;
  }
}

function sanitizeCardText(val, fallback = '', maxLen = 140) {
  const cleaned = String(val || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return fallback;
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
}

function parseTagList(rawVal, fallbackList = [], maxItems = 6) {
  const raw = String(rawVal || '')
    .split(/[,|\n/•·]+/g)
    .map(s => sanitizeCardText(s, '', 26))
    .filter(Boolean);
  const items = raw.length > 0 ? raw : fallbackList;
  const seen = new Set();
  const deduped = [];
  for (const item of items) {
    const k = item.toLowerCase();
    if (!seen.has(k)) {
      seen.add(k);
      deduped.push(item);
      if (deduped.length >= maxItems) break;
    }
  }
  return deduped;
}

function wrapTextLines(ctx, text, maxWidth, maxLines = 4) {
  const words = String(text || '').split(' ').filter(Boolean);
  if (words.length === 0) return ['—'];
  const lines = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else if (!current) {
      let chunk = '';
      for (const ch of word) {
        if (ctx.measureText(chunk + ch).width > maxWidth) break;
        chunk += ch;
      }
      lines.push(chunk || word.slice(0, 12));
      current = '';
      if (lines.length >= maxLines) break;
    } else {
      lines.push(current);
      if (lines.length >= maxLines) {
        current = '';
        break;
      }
      current = word;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  if (lines.length === maxLines && words.join(' ').length > lines.join(' ').length) {
    let last = lines[maxLines - 1];
    while (last.length > 3 && ctx.measureText(`${last}…`).width > maxWidth) {
      last = last.slice(0, -1);
    }
    lines[maxLines - 1] = `${last}…`;
  }
  return lines;
}

function drawCoverImage(ctx, img, x, y, w, h) {
  const iw = img.width || w;
  const ih = img.height || h;
  const scale = Math.max(w / iw, h / ih);
  const sw = iw * scale;
  const sh = ih * scale;
  const dx = x + (w - sw) / 2;
  const dy = y + (h - sh) / 2;
  ctx.drawImage(img, dx, dy, sw, sh);
}

/**
 * Draws the official Discord Clyde emblem cleanly inside the top-right header box.
 */
function drawDiscordLogo(ctx, cx, cy, size = 34) {
  ctx.save();
  ctx.translate(cx, cy);
  const s = size / 32;
  ctx.scale(s, s);
  ctx.fillStyle = '#ffffff';
  ctx.shadowColor = 'rgba(0, 255, 136, 0.55)';
  ctx.shadowBlur = 12;

  ctx.beginPath();
  ctx.moveTo(-19, -15);
  ctx.quadraticCurveTo(-28, -14, -33, -7);
  ctx.bezierCurveTo(-36, 4, -34, 15, -28, 22);
  ctx.quadraticCurveTo(-21, 27, -13, 27);
  ctx.lineTo(-9, 21);
  ctx.quadraticCurveTo(-13, 20, -16, 18);
  ctx.quadraticCurveTo(-6, 22, 6, 22);
  ctx.quadraticCurveTo(13, 20, 16, 18);
  ctx.lineTo(9, 21);
  ctx.lineTo(13, 27);
  ctx.quadraticCurveTo(21, 27, 28, 22);
  ctx.bezierCurveTo(34, 15, 36, 4, 33, -7);
  ctx.quadraticCurveTo(28, -14, 19, -15);
  ctx.lineTo(16, -10);
  ctx.quadraticCurveTo(6, -13, -6, -13);
  ctx.quadraticCurveTo(-12, -12, -16, -10);
  ctx.closePath();
  ctx.fill();

  // Eye cutouts matching background
  ctx.fillStyle = '#071510';
  ctx.shadowBlur = 0;
  ctx.beginPath();
  ctx.ellipse(-11, 5, 5.2, 6.4, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(11, 5, 5.2, 6.4, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawUserBustGlyph(ctx, cx, cy) {
  ctx.save();
  ctx.fillStyle = '#3ef5a3';
  ctx.beginPath();
  ctx.arc(cx, cy - 5, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx, cy + 10, 9.5, Math.PI * 1.1, Math.PI * 1.9);
  ctx.fill();
  ctx.restore();
}

function drawAtGlyph(ctx, cx, cy) {
  ctx.save();
  ctx.font = 'bold 20px "Roboto", "NotoSans", sans-serif';
  ctx.fillStyle = '#3ef5a3';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('@', cx, cy + 1);
  ctx.restore();
}

function drawLeafAccent(ctx, cx, cy, scale = 1) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  ctx.strokeStyle = 'rgba(72, 239, 165, 0.36)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(-12, 8);
  ctx.bezierCurveTo(-10, -8, 4, -12, 14, -8);
  ctx.bezierCurveTo(10, 6, -2, 12, -12, 8);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-12, 8);
  ctx.quadraticCurveTo(0, 0, 13, -7);
  ctx.stroke();
  ctx.restore();
}

function drawGameBadgeIcon(ctx, gameLabel, cx, cy) {
  const g = String(gameLabel || '').toLowerCase();
  ctx.save();
  ctx.translate(cx, cy);

  if (g.includes('valorant') || g === 'val') {
    ctx.fillStyle = '#ff4655';
    ctx.beginPath();
    ctx.moveTo(-9, -7);
    ctx.lineTo(-2, 4);
    ctx.lineTo(-2, 8);
    ctx.lineTo(-9, -1);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(9, -7);
    ctx.lineTo(1, 5);
    ctx.lineTo(1, 9);
    ctx.lineTo(9, -1);
    ctx.closePath();
    ctx.fill();
  } else if (g.includes('gta')) {
    ctx.fillStyle = '#39e77f';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.2;
    ctx.font = 'bold 16px "Roboto", "NotoSans", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.strokeText('V', 0, 1);
    ctx.fillText('V', 0, 1);
  } else if (g.includes('bgmi') || g.includes('pubg')) {
    // Stylized helmet icon
    ctx.fillStyle = '#e5f5ec';
    ctx.beginPath();
    ctx.arc(0, -1, 7.5, Math.PI, 0);
    ctx.lineTo(7.5, 4);
    ctx.lineTo(-7.5, 4);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#112920';
    ctx.fillRect(-5, -1, 10, 2.5);
  } else if (g.includes('minecraft') || g === 'mc') {
    ctx.fillStyle = '#4ade80';
    ctx.fillRect(-7, -7, 14, 14);
    ctx.fillStyle = '#14532d';
    ctx.fillRect(-4, -3, 3, 3);
    ctx.fillRect(1, -3, 3, 3);
    ctx.fillRect(-3, 2, 6, 3);
  } else if (g.includes('roblox')) {
    ctx.rotate(0.28);
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 3.2;
    ctx.strokeRect(-5.5, -5.5, 11, 11);
  } else {
    // Sleek controller badge
    ctx.strokeStyle = '#6ee7b7';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.roundRect(-9, -5.5, 18, 11, 4.5);
    ctx.stroke();
    ctx.fillStyle = '#6ee7b7';
    ctx.fillRect(-5.5, -1, 4, 1.6);
    ctx.fillRect(-4.3, -2.2, 1.6, 4);
    ctx.beginPath();
    ctx.arc(4.2, -1.2, 1.3, 0, Math.PI * 2);
    ctx.arc(6.4, 1.2, 1.3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawPillGrid(ctx, items, box, palette, withGameIcons = false) {
  const padX = 20;
  const startX = box.x + padX;
  const maxX = box.x + box.w - padX;
  let curX = startX;
  let curY = box.y + 72;
  const pillH = 42;
  const gapX = 12;
  const gapY = 12;

  ctx.save();
  for (let i = 0; i < items.length; i++) {
    const label = items[i];
    const theme = palette[i % palette.length];
    ctx.font = 'bold 20px "NotoSans", "Roboto", "NotoSansCJK", sans-serif';
    let textW = ctx.measureText(label).width;
    const iconPad = withGameIcons ? 28 : 0;
    const innerPad = 18;
    let pillW = Math.ceil(textW + innerPad * 2 + iconPad);
    const maxPillW = box.w - padX * 2;
    if (pillW > maxPillW) {
      pillW = maxPillW;
    }

    if (curX + pillW > maxX) {
      curX = startX;
      curY += pillH + gapY;
    }
    if (curY + pillH > box.y + box.h - 14) {
      break;
    }

    // Glowing dark frosted pill
    ctx.save();
    ctx.fillStyle = theme.fill;
    ctx.shadowColor = theme.glow;
    ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.roundRect(curX, curY, pillW, pillH, pillH / 2);
    ctx.fill();
    ctx.lineWidth = 2.0;
    ctx.strokeStyle = theme.border;
    ctx.stroke();
    ctx.restore();

    if (withGameIcons) {
      drawGameBadgeIcon(ctx, label, curX + 22, curY + pillH / 2);
    }

    ctx.save();
    ctx.font = 'bold 20px "NotoSans", "Roboto", "NotoSansCJK", sans-serif';
    ctx.fillStyle = '#f8fafc';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    let rendered = label;
    const availTextW = pillW - innerPad * 2 - iconPad;
    while (rendered.length > 3 && ctx.measureText(rendered).width > availTextW) {
      rendered = `${rendered.slice(0, -2)}…`;
    }
    ctx.fillText(rendered, curX + innerPad + iconPad, curY + pillH / 2 + 1);
    ctx.restore();

    curX += pillW + gapX;
  }
  ctx.restore();
}

function drawCardBox(ctx, box, title) {
  ctx.save();
  // Box fill
  ctx.fillStyle = 'rgba(5, 15, 11, 0.84)';
  ctx.shadowColor = 'rgba(0, 255, 136, 0.28)';
  ctx.shadowBlur = 16;
  ctx.beginPath();
  ctx.roundRect(box.x, box.y, box.w, box.h, 16);
  ctx.fill();

  // Crisp glowing emerald border
  ctx.shadowBlur = 8;
  ctx.lineWidth = 2.1;
  ctx.strokeStyle = 'rgba(36, 232, 146, 0.78)';
  ctx.stroke();
  ctx.restore();

  // Left angled neon bar + bold italic uppercase heading
  ctx.save();
  ctx.fillStyle = '#18f28d';
  ctx.shadowColor = 'rgba(24, 242, 141, 0.75)';
  ctx.shadowBlur = 8;
  ctx.beginPath();
  ctx.moveTo(box.x + 20, box.y + 18);
  ctx.lineTo(box.x + 28, box.y + 18);
  ctx.lineTo(box.x + 22, box.y + 42);
  ctx.lineTo(box.x + 14, box.y + 42);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.font = 'italic bold 22px "Roboto", "NotoSans", sans-serif';
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, box.x + 38, box.y + 30);
  ctx.restore();

  // Right corner subtle leaf watermark
  drawLeafAccent(ctx, box.x + box.w - 30, box.y + 30, 0.95);

  // Inner header divider hairline
  ctx.save();
  const hGrad = ctx.createLinearGradient(box.x + 16, box.y + 54, box.x + box.w - 16, box.y + 54);
  hGrad.addColorStop(0, 'rgba(36, 232, 146, 0.75)');
  hGrad.addColorStop(1, 'rgba(36, 232, 146, 0.14)');
  ctx.strokeStyle = hGrad;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(box.x + 16, box.y + 54);
  ctx.lineTo(box.x + box.w - 16, box.y + 54);
  ctx.stroke();
  ctx.restore();
}

export async function generateIntroCardFromData(data = {}) {
  if (!isCanvasAvailable) return null;

  const canvas = createCanvas(CARD_WIDTH, CARD_HEIGHT);
  const ctx = canvas.getContext('2d');

  // 1. Emerald Shinobi Backdrop Artwork (cover fit cleanly into 864x1080)
  const templateImg = await getIntroTemplateImage();
  if (templateImg) {
    drawCoverImage(ctx, templateImg, 0, 0, CARD_WIDTH, CARD_HEIGHT);
    // Subtle dark scrim on header, left portrait zone & lower 2x2 grid so typography pops sharply
    const scrim = ctx.createLinearGradient(0, 0, 0, CARD_HEIGHT);
    scrim.addColorStop(0, 'rgba(4, 14, 10, 0.72)');
    scrim.addColorStop(0.16, 'rgba(4, 14, 10, 0.25)');
    scrim.addColorStop(0.45, 'rgba(4, 14, 10, 0.45)');
    scrim.addColorStop(1, 'rgba(3, 10, 7, 0.85)');
    ctx.fillStyle = scrim;
    ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
  } else {
    const bgGrad = ctx.createLinearGradient(0, 0, 0, CARD_HEIGHT);
    bgGrad.addColorStop(0, '#05140d');
    bgGrad.addColorStop(0.5, '#082016');
    bgGrad.addColorStop(1, '#040e09');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
  }

  // Outer emerald card perimeter glow
  ctx.save();
  ctx.strokeStyle = 'rgba(24, 242, 141, 0.48)';
  ctx.lineWidth = 3;
  ctx.strokeRect(2, 2, CARD_WIDTH - 4, CARD_HEIGHT - 4);
  ctx.restore();

  // Top edge tricolor emerald-mint-amber accent ribbon matching Image 1
  ctx.save();
  const topBarGrad = ctx.createLinearGradient(0, 0, CARD_WIDTH, 0);
  topBarGrad.addColorStop(0, '#10b981');
  topBarGrad.addColorStop(0.35, '#00ff88');
  topBarGrad.addColorStop(0.75, '#f59e0b');
  topBarGrad.addColorStop(1, '#10b981');
  ctx.fillStyle = topBarGrad;
  ctx.fillRect(0, 0, CARD_WIDTH, 6);
  ctx.restore();

  // 2. Top Header Bar: Global Server Logo (Top-Left) + DISCORD CARD + Discord Logo (Top-Right)
  const guildNameUpper = sanitizeCardText(data.guildName || 'Discord Server', 'Discord Server', 28).toUpperCase();
  const serverIconCx = 96;
  const serverIconCy = 76;
  const serverIconRadius = 42;

  const guildIconImg = await fetchImageSafe(data.guildIconUrl);
  ctx.save();
  ctx.shadowColor = 'rgba(0, 255, 136, 0.72)';
  ctx.shadowBlur = 18;
  ctx.fillStyle = '#071a12';
  ctx.beginPath();
  ctx.arc(serverIconCx, serverIconCy, serverIconRadius, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.arc(serverIconCx, serverIconCy, serverIconRadius - 2, 0, Math.PI * 2);
  ctx.clip();
  if (guildIconImg) {
    drawCoverImage(ctx, guildIconImg, serverIconCx - serverIconRadius, serverIconCy - serverIconRadius, serverIconRadius * 2, serverIconRadius * 2);
  } else {
    const monogram = guildNameUpper
      .split(/\s+/)
      .slice(0, 2)
      .map(w => w[0] || '')
      .join('') || 'DC';
    const ph = ctx.createRadialGradient(serverIconCx, serverIconCy - 8, 4, serverIconCx, serverIconCy, serverIconRadius);
    ph.addColorStop(0, '#0f4c34');
    ph.addColorStop(1, '#051a11');
    ctx.fillStyle = ph;
    ctx.fillRect(serverIconCx - serverIconRadius, serverIconCy - serverIconRadius, serverIconRadius * 2, serverIconRadius * 2);
    ctx.fillStyle = '#4ade80';
    ctx.font = 'bold 30px "Roboto", "NotoSans", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(monogram, serverIconCx, serverIconCy + 2);
  }
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = '#18f28d';
  ctx.lineWidth = 2.6;
  ctx.shadowColor = 'rgba(24, 242, 141, 0.8)';
  ctx.shadowBlur = 10;
  ctx.beginPath();
  ctx.arc(serverIconCx, serverIconCy, serverIconRadius, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // Vertical separator right of Server Logo
  ctx.save();
  ctx.fillStyle = 'rgba(24, 242, 141, 0.85)';
  ctx.fillRect(160, 32, 3, 88);
  ctx.restore();

  // Top Center Header Text
  const headerCenterX = 432;
  ctx.save();
  ctx.font = 'bold 52px "Roboto", "NotoSans", sans-serif';
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0, 255, 136, 0.35)';
  ctx.shadowBlur = 14;
  ctx.fillText('DISCORD CARD', headerCenterX, 58);
  ctx.restore();

  const subtitleText = `${guildNameUpper}  •  MEMBER INTRODUCTION`;
  ctx.save();
  let subSize = 17;
  ctx.font = `bold ${subSize}px "Roboto", "NotoSans", sans-serif`;
  while (subSize > 12 && ctx.measureText(subtitleText).width > 515) {
    subSize -= 1;
    ctx.font = `bold ${subSize}px "Roboto", "NotoSans", sans-serif`;
  }
  ctx.fillStyle = 'rgba(226, 252, 239, 0.9)';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(subtitleText, headerCenterX, 106);
  ctx.restore();

  // Top-Right Official Discord Logo Badge
  drawDiscordLogo(ctx, 772, 74, 34);

  // Sleek neon emerald header bottom divider line
  ctx.save();
  const hdLine = ctx.createLinearGradient(28, 142, CARD_WIDTH - 28, 142);
  hdLine.addColorStop(0, '#18f28d');
  hdLine.addColorStop(0.6, '#18f28d');
  hdLine.addColorStop(0.8, '#f59e0b');
  hdLine.addColorStop(1, '#18f28d');
  ctx.strokeStyle = hdLine;
  ctx.lineWidth = 3;
  ctx.shadowColor = 'rgba(24, 242, 141, 0.7)';
  ctx.shadowBlur = 10;
  ctx.beginPath();
  ctx.moveTo(28, 142);
  ctx.lineTo(CARD_WIDTH - 28, 142);
  ctx.stroke();
  ctx.restore();

  // 3. Profile Identity Area: Framed Avatar + Status Orb + Nickname + @Username
  const avX = 44;
  const avY = 174;
  const avW = 248;
  const avH = 256;

  // Outer emerald portrait frame glow
  ctx.save();
  ctx.fillStyle = '#071a12';
  ctx.shadowColor = 'rgba(0, 255, 136, 0.75)';
  ctx.shadowBlur = 24;
  ctx.beginPath();
  ctx.roundRect(avX, avY, avW, avH, 24);
  ctx.fill();
  ctx.restore();

  const avatarImg = await fetchImageSafe(data.avatarUrl);
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(avX + 3, avY + 3, avW - 6, avH - 6, 21);
  ctx.clip();
  if (avatarImg) {
    drawCoverImage(ctx, avatarImg, avX + 3, avY + 3, avW - 6, avH - 6);
  } else {
    const phGrad = ctx.createLinearGradient(avX, avY, avX, avY + avH);
    phGrad.addColorStop(0, '#0f3d2a');
    phGrad.addColorStop(1, '#04120c');
    ctx.fillStyle = phGrad;
    ctx.fillRect(avX, avY, avW, avH);
    ctx.fillStyle = '#4ade80';
    ctx.font = 'bold 76px "Roboto", "NotoSans", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const initial = sanitizeCardText(data.nickname || data.displayName || data.name || 'M', 'M', 2)[0].toUpperCase();
    ctx.fillText(initial, avX + avW / 2, avY + avH / 2);
  }
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = '#3ef5a3';
  ctx.lineWidth = 3.2;
  ctx.shadowColor = 'rgba(0, 255, 136, 0.85)';
  ctx.shadowBlur = 12;
  ctx.beginPath();
  ctx.roundRect(avX, avY, avW, avH, 24);
  ctx.stroke();
  ctx.restore();

  // Live Discord Presence Orb (bottom-right of portrait)
  const st = String(data.presenceStatus || 'online').toLowerCase();
  const statusColor = st === 'dnd' ? '#ef4444' : st === 'idle' ? '#f59e0b' : st === 'offline' ? '#34d399' : '#18f28d';
  ctx.save();
  ctx.fillStyle = '#06130e';
  ctx.beginPath();
  ctx.arc(avX + avW - 14, avY + avH - 14, 21, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = statusColor;
  ctx.shadowColor = statusColor;
  ctx.shadowBlur = 12;
  ctx.beginPath();
  ctx.arc(avX + avW - 14, avY + avH - 14, 15, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Left vertical accent stripe next to Nickname block
  const idX = 326;
  ctx.save();
  ctx.fillStyle = 'rgba(24, 242, 141, 0.7)';
  ctx.fillRect(idX - 16, 224, 2.5, 166);
  ctx.restore();

  // NICKNAME label + dynamic server/custom nickname
  drawUserBustGlyph(ctx, idX + 12, 236);
  ctx.save();
  ctx.font = 'bold 18px "Roboto", "NotoSans", sans-serif';
  ctx.fillStyle = 'rgba(220, 252, 238, 0.88)';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('NICKNAME:', idX + 32, 236);
  ctx.restore();

  const nickStr = sanitizeCardText(data.nickname || data.name || data.displayName || 'Member', 'Member', 28);
  ctx.save();
  let nickSize = 48;
  ctx.font = `italic bold ${nickSize}px "NotoSans", "Roboto", "NotoSansCJK", sans-serif`;
  while (nickSize > 24 && ctx.measureText(nickStr).width > 490) {
    nickSize -= 2;
    ctx.font = `italic bold ${nickSize}px "NotoSans", "Roboto", "NotoSansCJK", sans-serif`;
  }
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
  ctx.shadowBlur = 10;
  ctx.fillText(nickStr, idX + 4, 286);
  const nickW = Math.min(480, Math.max(180, ctx.measureText(nickStr).width + 24));
  ctx.restore();

  // Neon emerald tapering swoosh below nickname
  ctx.save();
  const swGrad = ctx.createLinearGradient(idX, 322, idX + nickW, 322);
  swGrad.addColorStop(0, '#18f28d');
  swGrad.addColorStop(0.8, '#3ef5a3');
  swGrad.addColorStop(1, 'rgba(62, 245, 163, 0)');
  ctx.fillStyle = swGrad;
  ctx.beginPath();
  ctx.moveTo(idX, 319);
  ctx.lineTo(idX + nickW, 322);
  ctx.lineTo(idX, 325);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // @ USERNAME label + real Discord @username pill
  drawAtGlyph(ctx, idX + 12, 356);
  ctx.save();
  ctx.font = 'bold 18px "Roboto", "NotoSans", sans-serif';
  ctx.fillStyle = 'rgba(220, 252, 238, 0.88)';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('USERNAME:', idX + 32, 356);
  ctx.restore();

  const rawHandle = sanitizeCardText(data.username || '', '', 32).replace(/^@+/, '');
  const handleDisplay = rawHandle ? `@${rawHandle}` : '@member';
  ctx.save();
  let handleFontSize = 23;
  ctx.font = `italic bold ${handleFontSize}px "Roboto", "NotoSans", "NotoSansCJK", sans-serif`;
  while (handleFontSize > 15 && ctx.measureText(handleDisplay).width > 450) {
    handleFontSize -= 1;
    ctx.font = `italic bold ${handleFontSize}px "Roboto", "NotoSans", "NotoSansCJK", sans-serif`;
  }
  const handlePillW = Math.min(480, Math.max(170, Math.ceil(ctx.measureText(handleDisplay).width + 36)));
  const handlePillH = 44;
  ctx.fillStyle = 'rgba(6, 22, 16, 0.9)';
  ctx.shadowColor = 'rgba(24, 242, 141, 0.35)';
  ctx.shadowBlur = 10;
  ctx.beginPath();
  ctx.roundRect(idX, 380, handlePillW, handlePillH, 12);
  ctx.fill();
  ctx.lineWidth = 1.8;
  ctx.strokeStyle = 'rgba(36, 232, 146, 0.72)';
  ctx.stroke();

  ctx.shadowBlur = 0;
  ctx.fillStyle = '#ecfdf5';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(handleDisplay, idX + 18, 380 + handlePillH / 2 + 1);
  ctx.restore();

  // 4. Symmetric 2x2 Grid Boxes: ABOUT ME | HOBBIES | FAVORITE GAMES | FAVORITE FOODS
  const boxAbout = { x: 42, y: 462, w: 382, h: 242 };
  const boxHobbies = { x: 440, y: 462, w: 382, h: 242 };
  const boxGames = { x: 42, y: 722, w: 382, h: 242 };
  const boxFoods = { x: 440, y: 722, w: 382, h: 242 };

  drawCardBox(ctx, boxAbout, 'ABOUT ME');
  drawCardBox(ctx, boxHobbies, 'HOBBIES');
  drawCardBox(ctx, boxGames, 'FAVORITE GAMES');
  drawCardBox(ctx, boxFoods, 'FAVORITE FOODS');

  // Card 1: About Me paragraph
  const aboutText = sanitizeCardText(data.about || data.vibe || 'Glad to be here!', 'Glad to be here!', 160);
  ctx.save();
  let aboutSize = 23;
  ctx.font = `bold ${aboutSize}px "NotoSans", "Roboto", "NotoSansCJK", sans-serif`;
  let aboutLines = wrapTextLines(ctx, aboutText, boxAbout.w - 44, 4);
  if (aboutLines.length >= 4) {
    aboutSize = 20;
    ctx.font = `bold ${aboutSize}px "NotoSans", "Roboto", "NotoSansCJK", sans-serif`;
    aboutLines = wrapTextLines(ctx, aboutText, boxAbout.w - 44, 5);
  }
  ctx.fillStyle = '#f8fafc';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.75)';
  ctx.shadowBlur = 6;
  const aboutGap = aboutSize + 10;
  aboutLines.forEach((ln, idx) => {
    ctx.fillText(ln, boxAbout.x + 22, boxAbout.y + 76 + idx * aboutGap);
  });
  ctx.restore();

  // Card 2: Hobbies pills
  const hobbyPalette = [
    { fill: 'rgba(18, 28, 72, 0.85)', border: '#60a5fa', glow: 'rgba(96, 165, 250, 0.5)' },
    { fill: 'rgba(8, 44, 30, 0.85)', border: '#34d399', glow: 'rgba(52, 211, 153, 0.5)' },
    { fill: 'rgba(54, 28, 10, 0.85)', border: '#fb923c', glow: 'rgba(251, 146, 60, 0.5)' },
    { fill: 'rgba(34, 22, 68, 0.85)', border: '#818cf8', glow: 'rgba(129, 140, 248, 0.5)' }
  ];
  const hobbiesList = parseTagList(data.hobbies || data.interests, ['Gaming', 'Music', 'Chilling'], 6);
  drawPillGrid(ctx, hobbiesList, boxHobbies, hobbyPalette, false);

  // Card 3: Favorite Games pills with game badges
  const gamePalette = [
    { fill: 'rgba(14, 24, 58, 0.88)', border: '#3b82f6', glow: 'rgba(59, 130, 246, 0.55)' },
    { fill: 'rgba(8, 42, 28, 0.88)', border: '#22c55e', glow: 'rgba(34, 197, 94, 0.55)' },
    { fill: 'rgba(10, 38, 34, 0.88)', border: '#2dd4bf', glow: 'rgba(45, 212, 191, 0.55)' }
  ];
  const gamesList = parseTagList(data.games, ['Gaming', 'Co-op'], 6);
  drawPillGrid(ctx, gamesList, boxGames, gamePalette, true);

  // Card 4: Favorite Foods pills
  const foodPalette = [
    { fill: 'rgba(48, 34, 8, 0.88)', border: '#facc15', glow: 'rgba(250, 204, 21, 0.5)' },
    { fill: 'rgba(44, 30, 10, 0.88)', border: '#fbbf24', glow: 'rgba(251, 191, 36, 0.5)' },
    { fill: 'rgba(54, 24, 10, 0.88)', border: '#f97316', glow: 'rgba(249, 115, 22, 0.5)' }
  ];
  const foodsList = parseTagList(data.foods, ['Pizza', 'Biryani'], 6);
  drawPillGrid(ctx, foodsList, boxFoods, foodPalette, false);

  // 5. Bottom Banner: {GUILD_NAME_UPPER} COMMUNITY • FAN-MADE INTRO CARD
  const footY = 994;
  ctx.save();
  ctx.fillStyle = 'rgba(4, 18, 12, 0.94)';
  ctx.beginPath();
  ctx.moveTo(46, footY);
  ctx.lineTo(CARD_WIDTH - 46, footY);
  ctx.lineTo(CARD_WIDTH - 28, footY + 34);
  ctx.lineTo(CARD_WIDTH - 46, footY + 62);
  ctx.lineTo(46, footY + 62);
  ctx.lineTo(28, footY + 34);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(24, 242, 141, 0.7)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Glowing side corner blades
  ctx.fillStyle = '#18f28d';
  ctx.beginPath();
  ctx.moveTo(0, footY - 8);
  ctx.lineTo(54, footY + 62);
  ctx.lineTo(22, footY + 62);
  ctx.lineTo(0, footY + 26);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(CARD_WIDTH, footY - 8);
  ctx.lineTo(CARD_WIDTH - 54, footY + 62);
  ctx.lineTo(CARD_WIDTH - 22, footY + 62);
  ctx.lineTo(CARD_WIDTH, footY + 26);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  const footerLabel = `${guildNameUpper} COMMUNITY  •  FAN-MADE INTRO CARD`;
  ctx.save();
  let footSize = 19;
  ctx.font = `bold ${footSize}px "Roboto", "NotoSans", sans-serif`;
  while (footSize > 13 && ctx.measureText(footerLabel).width > 720) {
    footSize -= 1;
    ctx.font = `bold ${footSize}px "Roboto", "NotoSans", sans-serif`;
  }
  ctx.fillStyle = '#d1fae5';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(footerLabel, CARD_WIDTH / 2, footY + 31);
  ctx.restore();

  return canvas.toBuffer('image/png');
}

export async function generateIntroCard(data = {}) {
  if (isMainThread) {
    const res = await runCanvasTask('introCard', [data], () => generateIntroCardFromData(data));
    if (res) return Buffer.isBuffer(res) ? res : Buffer.from(res);
  }
  return await generateIntroCardFromData(data);
}

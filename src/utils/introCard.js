import { createCanvas, loadImage, registerFont, isCanvasAvailable } from './canvas.js';
import { isMainThread, runCanvasTask } from './canvasWorkerHost.js';
import path from 'path';
import fs from 'fs';

const CARD_WIDTH = 864;
const CARD_HEIGHT = 1152;
const TEMPLATE_PATH = path.resolve('assets/intro_card_template.jpg');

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
  if (!fs.existsSync(TEMPLATE_PATH)) return null;
  cachedTemplateImg = await loadImage(TEMPLATE_PATH);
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

function sanitizeCardText(val, fallback = '', maxLen = 90) {
  const cleaned = String(val || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return fallback;
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
}

function wrapTextLines(ctx, text, maxWidth, maxLines = 2) {
  const words = String(text || '').split(' ').filter(Boolean);
  if (words.length === 0) return ['—'];
  const lines = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else if (!current) {
      // Single ultra-long token: hard-wrap with ellipsis if needed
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

function drawVectorIcon(ctx, type, cx, cy) {
  ctx.save();
  ctx.strokeStyle = '#ffffff';
  ctx.fillStyle = '#ffffff';
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (type === 'user') {
    ctx.beginPath();
    ctx.arc(cx, cy - 5, 5.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy + 12, 10, Math.PI * 1.12, Math.PI * 1.88);
    ctx.stroke();
  } else if (type === 'badge') {
    // Twin star / identity spark
    ctx.beginPath();
    ctx.moveTo(cx, cy - 11);
    ctx.lineTo(cx + 8, cy - 4);
    ctx.lineTo(cx + 6, cy + 8);
    ctx.lineTo(cx, cy + 12);
    ctx.lineTo(cx - 6, cy + 8);
    ctx.lineTo(cx - 8, cy - 4);
    ctx.closePath();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, 2.5, 0, Math.PI * 2);
    ctx.fill();
  } else if (type === 'calendar') {
    ctx.beginPath();
    ctx.roundRect(cx - 10, cy - 8, 20, 18, 3);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - 10, cy - 2);
    ctx.lineTo(cx + 10, cy - 2);
    ctx.moveTo(cx - 5, cy - 11);
    ctx.lineTo(cx - 5, cy - 6);
    ctx.moveTo(cx + 5, cy - 11);
    ctx.lineTo(cx + 5, cy - 6);
    ctx.stroke();
  } else if (type === 'gamepad') {
    ctx.beginPath();
    ctx.roundRect(cx - 12, cy - 7, 24, 14, 6);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - 7, cy - 3);
    ctx.lineTo(cx - 7, cy + 3);
    ctx.moveTo(cx - 10, cy);
    ctx.lineTo(cx - 4, cy);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx + 5, cy - 2, 1.5, 0, Math.PI * 2);
    ctx.arc(cx + 8, cy + 2, 1.5, 0, Math.PI * 2);
    ctx.fill();
  } else if (type === 'vibe') {
    ctx.beginPath();
    ctx.moveTo(cx, cy + 9);
    ctx.bezierCurveTo(cx - 13, cy + 1, cx - 12, cy - 10, cx - 4, cy - 10);
    ctx.bezierCurveTo(cx - 1, cy - 10, cx, cy - 6, cx, cy - 6);
    ctx.bezierCurveTo(cx, cy - 6, cx + 1, cy - 10, cx + 4, cy - 10);
    ctx.bezierCurveTo(cx + 12, cy - 10, cx + 13, cy + 1, cx, cy + 9);
    ctx.closePath();
    ctx.stroke();
  }
  ctx.restore();
}

function drawLaurelSprig(ctx, cx, cy, flip = 1) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(flip, 1);
  ctx.strokeStyle = '#eab667';
  ctx.fillStyle = '#f3cb84';
  ctx.lineWidth = 1.8;

  ctx.beginPath();
  ctx.moveTo(0, 6);
  ctx.quadraticCurveTo(16, 4, 28, -10);
  ctx.stroke();

  const leaves = [
    { x: 6, y: 2, a: -0.9 },
    { x: 14, y: -1, a: -1.1 },
    { x: 22, y: -6, a: -1.25 },
    { x: 10, y: 6, a: 0.35 },
    { x: 19, y: 2, a: 0.15 }
  ];
  for (const lf of leaves) {
    ctx.save();
    ctx.translate(lf.x, lf.y);
    ctx.rotate(lf.a);
    ctx.beginPath();
    ctx.ellipse(0, 0, 5.2, 2.3, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

function drawSparkleStar(ctx, cx, cy, r = 8) {
  ctx.save();
  ctx.fillStyle = '#ffd59a';
  ctx.shadowColor = 'rgba(255, 195, 120, 0.85)';
  ctx.shadowBlur = 10;
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.quadraticCurveTo(cx + r * 0.16, cy - r * 0.16, cx + r, cy);
  ctx.quadraticCurveTo(cx + r * 0.16, cy + r * 0.16, cx, cy + r);
  ctx.quadraticCurveTo(cx - r * 0.16, cy + r * 0.16, cx - r, cy);
  ctx.quadraticCurveTo(cx - r * 0.16, cy - r * 0.16, cx, cy - r);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export async function generateIntroCardFromData(data = {}) {
  if (!isCanvasAvailable) return null;

  const canvas = createCanvas(CARD_WIDTH, CARD_HEIGHT);
  const ctx = canvas.getContext('2d');

  const templateImg = await getIntroTemplateImage();
  if (templateImg) {
    ctx.drawImage(templateImg, 0, 0, CARD_WIDTH, CARD_HEIGHT);
  } else {
    const bgGrad = ctx.createLinearGradient(0, 0, 0, CARD_HEIGHT);
    bgGrad.addColorStop(0, '#140306');
    bgGrad.addColorStop(0.5, '#26060b');
    bgGrad.addColorStop(1, '#0d0204');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
  }

  // 1. User Circular Avatar cleanly inside the top-left golden-crimson HNL wreath ring
  const avatarCx = 114;
  const avatarCy = 123;
  const avatarRadius = 50;

  const avatarImg = await fetchImageSafe(data.avatarUrl);
  ctx.save();
  ctx.beginPath();
  ctx.arc(avatarCx, avatarCy, avatarRadius, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();

  if (avatarImg) {
    ctx.drawImage(avatarImg, avatarCx - avatarRadius, avatarCy - avatarRadius, avatarRadius * 2, avatarRadius * 2);
    // Subtle dark edge vignette so avatar melts naturally into crimson wreath
    const vig = ctx.createRadialGradient(avatarCx, avatarCy, avatarRadius * 0.55, avatarCx, avatarCy, avatarRadius);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(18,2,5,0.42)');
    ctx.fillStyle = vig;
    ctx.fillRect(avatarCx - avatarRadius, avatarCy - avatarRadius, avatarRadius * 2, avatarRadius * 2);
  } else {
    const phGrad = ctx.createRadialGradient(avatarCx, avatarCy - 10, 6, avatarCx, avatarCy, avatarRadius);
    phGrad.addColorStop(0, '#5a1220');
    phGrad.addColorStop(1, '#180408');
    ctx.fillStyle = phGrad;
    ctx.fillRect(avatarCx - avatarRadius, avatarCy - avatarRadius, avatarRadius * 2, avatarRadius * 2);
    ctx.fillStyle = '#ffe5cc';
    ctx.font = 'bold 38px "Cinzel", "Roboto", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const initial = sanitizeCardText(data.name || data.displayName || 'A', 'A', 2)[0].toUpperCase();
    ctx.fillText(initial, avatarCx, avatarCy + 2);
  }
  ctx.restore();

  // Crisp glowing crimson-gold rim framing the inserted PFP cleanly inside the wreath
  ctx.save();
  const rimGrad = ctx.createLinearGradient(avatarCx - avatarRadius, avatarCy - avatarRadius, avatarCx + avatarRadius, avatarCy + avatarRadius);
  rimGrad.addColorStop(0, 'rgba(255, 195, 118, 0.95)');
  rimGrad.addColorStop(0.5, 'rgba(255, 58, 86, 0.95)');
  rimGrad.addColorStop(1, 'rgba(255, 200, 128, 0.9)');
  ctx.strokeStyle = rimGrad;
  ctx.lineWidth = 2.8;
  ctx.shadowColor = 'rgba(255, 52, 80, 0.75)';
  ctx.shadowBlur = 10;
  ctx.beginPath();
  ctx.arc(avatarCx, avatarCy, avatarRadius + 0.5, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // 2. Top Header: Crown is centered at x ≈ 412, y = 31..85
  const headerCx = 415;
  const rawHeading = sanitizeCardText(data.displayName || data.name || 'New Member', 'New Member', 26).toUpperCase();
  const displayHeadline = rawHeading;

  ctx.save();
  let titleSize = 36;
  ctx.font = `bold ${titleSize}px "Cinzel", "NotoSansCJK", "Roboto", serif`;
  while (titleSize > 21 && ctx.measureText(displayHeadline).width > 365) {
    titleSize -= 2;
    ctx.font = `bold ${titleSize}px "Cinzel", "NotoSansCJK", "Roboto", serif`;
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(255, 38, 68, 0.55)';
  ctx.shadowBlur = 14;
  const titleGrad = ctx.createLinearGradient(headerCx - 160, 112, headerCx + 160, 148);
  titleGrad.addColorStop(0, '#fff7ec');
  titleGrad.addColorStop(0.5, '#ffe7c4');
  titleGrad.addColorStop(1, '#fff3e2');
  ctx.fillStyle = titleGrad;
  ctx.fillText(displayHeadline, headerCx, 130);
  ctx.restore();

  const handleText = data.username ? `@${sanitizeCardText(data.username, 'member', 32)}` : '';
  if (handleText) {
    ctx.save();
    ctx.font = 'bold 19px "Roboto", "NotoSans", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(255, 224, 224, 0.86)';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.8)';
    ctx.shadowBlur = 6;
    ctx.fillText(handleText, headerCx, 166);
    ctx.restore();
  }

  // Subtle gradient hairline below header
  ctx.save();
  const hrGrad = ctx.createLinearGradient(headerCx - 150, 190, headerCx + 150, 190);
  hrGrad.addColorStop(0, 'rgba(255, 80, 95, 0)');
  hrGrad.addColorStop(0.5, 'rgba(255, 225, 225, 0.65)');
  hrGrad.addColorStop(1, 'rgba(255, 80, 95, 0)');
  ctx.strokeStyle = hrGrad;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(headerCx - 150, 190);
  ctx.lineTo(headerCx + 150, 190);
  ctx.stroke();
  ctx.restore();

  // 3. Streamlined 5 Questions Inside Left Glass Panel (y = 240..961, safe text width up to x = 532)
  const fields = [
    {
      icon: 'user',
      label: 'NAME',
      value: sanitizeCardText(data.name || data.displayName, 'Not Set', 32),
      muted: !data.name
    },
    {
      icon: 'badge',
      label: 'AGE & PRONOUNS',
      value: sanitizeCardText(data.agePronouns, 'Ask me!', 36),
      muted: !data.agePronouns
    },
    {
      icon: 'calendar',
      label: 'BIRTHDAY',
      value: sanitizeCardText(data.birthday, 'Mystery', 28),
      muted: !data.birthday
    },
    {
      icon: 'gamepad',
      label: 'INTERESTS & GAMES',
      value: sanitizeCardText(data.interests, 'Gaming & Chilling', 80),
      muted: !data.interests
    },
    {
      icon: 'vibe',
      label: 'ONE-LINE VIBE',
      value: sanitizeCardText(data.vibe, 'Glad to be here!', 95),
      muted: !data.vibe
    }
  ];

  const startY = 278;
  const rowHeight = 130;
  const iconCx = 94;
  const textX = 138;
  const textMaxW = 395;

  for (let i = 0; i < fields.length; i++) {
    const f = fields[i];
    const rowTop = startY + i * rowHeight;
    const badgeCy = rowTop + 48;

    // Crimson glowing icon ring
    ctx.save();
    ctx.shadowColor = 'rgba(255, 42, 72, 0.65)';
    ctx.shadowBlur = 14;
    ctx.fillStyle = 'rgba(135, 16, 32, 0.72)';
    ctx.beginPath();
    ctx.arc(iconCx, badgeCy, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 68, 92, 0.92)';
    ctx.lineWidth = 2.0;
    ctx.stroke();
    ctx.restore();

    drawVectorIcon(ctx, f.icon, iconCx, badgeCy);

    // Label
    ctx.save();
    ctx.font = 'bold 16px "Roboto", "NotoSans", sans-serif';
    ctx.fillStyle = '#ff4b63';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.shadowColor = 'rgba(255, 40, 70, 0.45)';
    ctx.shadowBlur = 6;
    ctx.fillText(f.label, textX, rowTop + 16);
    ctx.restore();

    // Answer (1-2 clean wrapped lines)
    ctx.save();
    let ansSize = 24;
    ctx.font = `bold ${ansSize}px "NotoSans", "Roboto", "NotoSansCJK", sans-serif`;
    let lines = wrapTextLines(ctx, f.value, textMaxW, 2);
    if (lines.length > 1) {
      ansSize = 21;
      ctx.font = `bold ${ansSize}px "NotoSans", "Roboto", "NotoSansCJK", sans-serif`;
      lines = wrapTextLines(ctx, f.value, textMaxW, 2);
    }
    ctx.fillStyle = f.muted ? 'rgba(255, 232, 232, 0.64)' : '#ffffff';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
    ctx.shadowBlur = 6;

    const lineGap = ansSize + 5;
    lines.forEach((ln, li) => {
      ctx.fillText(ln, textX, rowTop + 42 + li * lineGap);
    });
    ctx.restore();

    // Subtle divider between rows
    if (i < fields.length - 1) {
      const divY = rowTop + rowHeight - 10;
      ctx.save();
      const divGrad = ctx.createLinearGradient(74, divY, 536, divY);
      divGrad.addColorStop(0, 'rgba(255, 62, 88, 0.34)');
      divGrad.addColorStop(0.65, 'rgba(255, 62, 88, 0.14)');
      divGrad.addColorStop(1, 'rgba(255, 62, 88, 0)');
      ctx.strokeStyle = divGrad;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(74, divY);
      ctx.lineTo(536, divY);
      ctx.stroke();
      ctx.restore();
    }
  }

  // 4. Bottom Footer: WELCOME + Joined Date & Member Number
  const footerCx = 432;
  ctx.save();
  ctx.font = 'bold 37px "Cinzel", "Roboto", serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(255, 165, 95, 0.45)';
  ctx.shadowBlur = 12;
  const wGrad = ctx.createLinearGradient(footerCx - 110, 1015, footerCx + 110, 1055);
  wGrad.addColorStop(0, '#fff2d8');
  wGrad.addColorStop(0.5, '#ffd79a');
  wGrad.addColorStop(1, '#fff0d4');
  ctx.fillStyle = wGrad;
  ctx.fillText('WELCOME', footerCx, 1036);
  ctx.restore();

  drawLaurelSprig(ctx, footerCx - 120, 1036, -1);
  drawLaurelSprig(ctx, footerCx + 120, 1036, 1);

  const joinDateStr = sanitizeCardText(data.joinedLabel || 'Joined Today', 'Joined Today', 28);
  const memberNumStr = data.memberNumber ? `Member #${data.memberNumber}` : 'Verified Member';
  const metaLine = `${joinDateStr}  •  ${memberNumStr}`;

  ctx.save();
  ctx.font = 'bold 20px "Roboto", "NotoSans", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(255, 240, 228, 0.94)';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.9)';
  ctx.shadowBlur = 8;
  ctx.fillText(metaLine, footerCx, 1084);
  const metaHalfW = ctx.measureText(metaLine).width / 2;
  drawSparkleStar(ctx, footerCx - metaHalfW - 22, 1084, 7);
  drawSparkleStar(ctx, footerCx + metaHalfW + 22, 1084, 7);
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

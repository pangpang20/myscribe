// 生成扩展图标（纯 Node，无第三方依赖）：圆角渐变底 + 三条“步骤卡片”图形
import zlib from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';

const outDir = path.resolve('public/icon');
fs.mkdirSync(outDir, { recursive: true });

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function encodePng(w, h, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6; // RGBA 8bit
  const stride = w * 4 + 1;
  const raw = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    raw[y * stride] = 0;
    rgba.copy(raw, y * stride + 1, y * w * 4, (y + 1) * w * 4);
  }
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// 形状函数：坐标归一化到 [0,1]
function inRoundRect(x, y, x0, y0, x1, y1, r) {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.max(x0 + r, Math.min(x, x1 - r));
  const cy = Math.max(y0 + r, Math.min(y, y1 - r));
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}
function inCircle(x, y, cx, cy, r) { return (x - cx) ** 2 + (y - cy) ** 2 <= r * r; }

function sample(x, y) {
  // 返回 [r,g,b,a] 0..1，透明表示无覆盖
  if (!inRoundRect(x, y, 0.02, 0.02, 0.98, 0.98, 0.22)) return null;
  // 背景渐变：#2b5cff -> #7b3ff2
  const t = Math.min(1, Math.max(0, (x + y) / 2));
  let r = 0x2b + (0x7b - 0x2b) * t, g = 0x5c + (0x3f - 0x5c) * t, b = 0xff + (0xf2 - 0xff) * t;
  const white = [1, 1, 1];
  // 三张步骤卡片（白色圆角小横条）+ 左侧圆点
  const cards = [[0.36, 0.24, 0.82, 0.40], [0.36, 0.44, 0.82, 0.60], [0.36, 0.64, 0.70, 0.80]];
  for (let i = 0; i < cards.length; i++) {
    const [x0, y0, x1, y1] = cards[i];
    if (inRoundRect(x, y, x0, y0, x1, y1, 0.05)) { const k = 0.92; r = r + (255 - r) * k; g = g + (255 - g) * k; b = b + (255 - b) * k; }
    if (inCircle(x, y, 0.24, (y0 + y1) / 2, 0.058)) { r = 255; g = 255; b = 255; }
  }
  void white;
  return [r / 255, g / 255, b / 255, 1];
}

for (const size of [16, 32, 48, 128]) {
  const W = size, H = size;
  const buf = Buffer.alloc(W * H * 4);
  const SS = 4; // 4x4 超采样
  for (let py = 0; py < H; py++) {
    for (let px = 0; px < W; px++) {
      let rr = 0, gg = 0, bb = 0, aa = 0;
      for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
        const x = (px + (sx + 0.5) / SS) / W, y = (py + (sy + 0.5) / SS) / H;
        const c = sample(x, y);
        if (c) { rr += c[0]; gg += c[1]; bb += c[2]; aa += 1; }
      }
      const n = SS * SS;
      const a = aa / n;
      const o = (py * W + px) * 4;
      if (aa > 0) { buf[o] = Math.round((rr / aa) * 255); buf[o + 1] = Math.round((gg / aa) * 255); buf[o + 2] = Math.round((bb / aa) * 255); }
      buf[o + 3] = Math.round(a * 255);
    }
  }
  fs.writeFileSync(path.join(outDir, `${size}.png`), encodePng(W, H, buf));
  console.log('icon', size);
}

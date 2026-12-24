// Generates the PWA icons with zero dependencies (a tiny PNG encoder on zlib).
import fs from "node:fs";
import zlib from "node:zlib";

const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([length, typeBuf, data, crc]);
}
function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (width * 4 + 1)] = 0;
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function draw(size, maskable = false) {
  const rgba = Buffer.alloc(size * size * 4);
  const s = size / 512;
  const set = (x, y, r, g, b, a = 255) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const i = (Math.round(y) * size + Math.round(x)) * 4;
    const alpha = a / 255;
    // Simple source-over blend for antialiased edges.
    rgba[i] = Math.round(rgba[i] * (1 - alpha) + r * alpha);
    rgba[i + 1] = Math.round(rgba[i + 1] * (1 - alpha) + g * alpha);
    rgba[i + 2] = Math.round(rgba[i + 2] * (1 - alpha) + b * alpha);
    rgba[i + 3] = Math.max(rgba[i + 3], Math.round(255 * alpha));
  };
  const inRound = (x, y, rx, ry, rw, rh, r) => {
    if (x < rx || y < ry || x > rx + rw || y > ry + rh) return 0;
    const cx = Math.max(rx + r, Math.min(x, rx + rw - r));
    const cy = Math.max(ry + r, Math.min(y, ry + rh - r));
    const d = (x - cx) ** 2 + (y - cy) ** 2;
    return d <= r * r ? 1 : 0;
  };

  const blue = [31, 75, 255];
  const ink = [18, 21, 31];
  const cream = [255, 248, 232];
  const paper = [244, 241, 234];
  const lemon = [255, 228, 92];
  const coral = [255, 122, 89];

  // Background.
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (maskable) set(x, y, ...blue);
      else {
        // Supersample the rounded corners.
        let cover = 0;
        for (let sy = 0; sy < 2; sy += 1) for (let sx = 0; sx < 2; sx += 1) cover += inRound((x + (sx + 0.5) / 2) / s, (y + (sy + 0.5) / 2) / s, 0, 0, 512, 512, 112);
        if (cover === 4) set(x, y, ...blue);
        else if (cover > 0) set(x, y, ...blue, (cover / 4) * 255);
      }
    }
  }

  const off = maskable ? 0.1 * size : 0;
  const scale = (size - 2 * off) / 512;
  const mx = (v) => off + v * scale;
  const fillM = (rx, ry, rw, rh, r, color) => {
    const x0 = Math.floor(mx(rx));
    const x1 = Math.ceil(mx(rx + rw));
    const y0 = Math.floor(mx(ry));
    const y1 = Math.ceil(mx(ry + rh));
    const R = r * scale;
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        let cover = 0;
        for (let sy = 0; sy < 2; sy += 1) for (let sx = 0; sx < 2; sx += 1) cover += inRound((x + (sx + 0.5) / 2 - off) / scale, (y + (sy + 0.5) / 2 - off) / scale, rx, ry, rw, rh, r);
        if (cover === 4) set(x, y, ...color);
        else if (cover > 0) set(x, y, ...color, (cover / 4) * 255);
      }
    }
    void R;
  };
  const circleM = (cx, cy, rad, color) => {
    const Cx = mx(cx);
    const Cy = mx(cy);
    const R = rad * scale;
    for (let y = Math.floor(Cy - R - 1); y < Math.ceil(Cy + R + 1); y += 1) {
      for (let x = Math.floor(Cx - R - 1); x < Math.ceil(Cx + R + 1); x += 1) {
        let cover = 0;
        for (let sy = 0; sy < 2; sy += 1) for (let sx = 0; sx < 2; sx += 1) {
          const dx = x + (sx + 0.5) / 2 - Cx;
          const dy = y + (sy + 0.5) / 2 - Cy;
          if (dx * dx + dy * dy <= R * R) cover += 1;
        }
        if (cover === 4) set(x, y, ...color);
        else if (cover > 0) set(x, y, ...color, (cover / 4) * 255);
      }
    }
  };

  circleM(394, 116, 56, lemon);
  fillM(118, 146, 170, 282, 22, cream);
  fillM(228, 146, 166, 282, 22, paper);
  fillM(255, 150, 12, 270, 6, ink);
  for (const yy of [190, 228, 266]) {
    fillM(152, yy, 80, 14, 7, blue);
    fillM(306, yy, 66, 14, 7, blue);
  }
  fillM(152, 314, 82, 12, 6, ink);
  fillM(306, 302, 54, 12, 6, ink);
  fillM(332, 92, 48, 78, 6, coral);
  fillM(353, 140, 7, 28, 3, paper);

  return encodePng(size, size, rgba);
}

fs.writeFileSync("apps/web/public/icon-192.png", draw(192));
fs.writeFileSync("apps/web/public/icon-512.png", draw(512));
fs.writeFileSync("apps/web/public/icon-maskable-512.png", draw(512, true));
console.log("Generated PWA icons in apps/web/public");

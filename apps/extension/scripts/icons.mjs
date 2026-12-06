// Deterministic 8-bit RGBA PNG writer for the extension icons. The mark is a
// rounded square in the project blue with three code bars; no external tools.
import { writeFile } from "node:fs/promises";
import { deflateSync } from "node:zlib";

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function icon(size) {
  const pixels = Buffer.alloc((size * 4 + 1) * size);
  const radius = size * 0.22;
  const inside = (x, y) => {
    if (x < radius) return y >= radius || Math.hypot(x - radius, y - radius) <= radius;
    if (x > size - 1 - radius) return y >= radius || Math.hypot(x - (size - 1 - radius), y - radius) <= radius;
    if (y < radius) return x >= radius || Math.hypot(x - radius, y - radius) <= radius;
    if (y > size - 1 - radius) return x >= radius || Math.hypot(x - radius, y - (size - 1 - radius)) <= radius;
    return true;
  };
  const bars = [
    [0.24, 0.3, 0.58],
    [0.24, 0.47, 0.72],
    [0.24, 0.64, 0.48],
  ];
  for (let y = 0; y < size; y += 1) {
    pixels[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x += 1) {
      const offset = y * (size * 4 + 1) + 1 + x * 4;
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      if (inside(x, y)) {
        const shade = 0.82 + 0.18 * (y / size);
        r = Math.round((0x4d / 255) * 255 * shade);
        g = Math.round((0x86 / 255) * 255 * shade);
        b = Math.round((0xad / 255) * 255 * shade);
        a = 255;
        for (const [x0, y0, width] of bars) {
          if (x >= x0 * size && x < (x0 + width) * size && y >= y0 * size && y < (y0 + 0.1) * size) {
            r = 0xed;
            g = 0xf3;
            b = 0xf7;
          }
        }
      }
      pixels[offset] = r;
      pixels[offset + 1] = g;
      pixels[offset + 2] = b;
      pixels[offset + 3] = a;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

export async function writeIcons(directory) {
  await writeFile(`${directory}/icon16.png`, icon(16));
  await writeFile(`${directory}/icon32.png`, icon(32));
  await writeFile(`${directory}/icon48.png`, icon(48));
  await writeFile(`${directory}/icon128.png`, icon(128));
}

import { randomInt } from 'node:crypto';
import { deflateSync } from 'node:zlib';

/**
 * Unambiguous alphanumeric alphabet (excludes 0/O, 1/I/L, 5/S, 2/Z, 8/B to prevent OCR false failures).
 */
const OCR_ALPHABET = 'ACDEFGHJKMNPQRTUVWXY34679';

export function randomOcrCode(length = 4): string {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += OCR_ALPHABET[randomInt(OCR_ALPHABET.length)];
  }
  return out;
}

export function randomTwoDigitNumber(_min?: number, _max?: number): number {
  const digits = [2, 3, 4, 6, 7];
  const tens = digits[randomInt(digits.length)];
  const ones = digits[randomInt(digits.length)];
  return tens * 10 + ones;
}

/**
 * Crisp 5x7 pixel bitmap font for uppercase letters & digits.
 * Used to synthesize high-contrast OCR verification PNGs with zero external dependencies.
 */
const FONT_5X7: Record<string, string[]> = {
  '0': ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['01110', '10000', '11110', '10001', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11100', '10010', '10001', '10001', '10001', '10010', '11100'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
};

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])) >>> 0, 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodeRgbPng(width: number, height: number, pixels: Uint8Array): string {
  const raw = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (1 + width * 3);
    raw[rowStart] = 0; // filter type 0
    const srcStart = y * width * 3;
    raw.set(pixels.subarray(srcStart, srcStart + width * 3), rowStart + 1);
  }
  const idatData = deflateSync(raw);
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idatData),
    pngChunk('IEND', Buffer.alloc(0)),
  ]).toString('base64');
}

/**
 * Generates a crisp, high-contrast PNG rendering `text` in bold scaled pixel letters.
 * Impossible to guess without actually receiving and visually decoding the image pixels!
 */
export function buildOcrBadgePngBase64(
  text: string,
  opts?: {
    bgRgb?: [number, number, number];
    fgRgb?: [number, number, number];
    borderRgb?: [number, number, number];
    scale?: number;
  },
): string {
  const clean = text.toUpperCase();
  const scale = opts?.scale ?? 8;
  const glyphW = 5 * scale;
  const glyphH = 7 * scale;
  const gap = 3 * scale;
  const padX = 5 * scale;
  const padY = 4 * scale;

  const width = padX * 2 + clean.length * glyphW + Math.max(0, clean.length - 1) * gap;
  const height = padY * 2 + glyphH;
  const bg = opts?.bgRgb ?? [255, 255, 255];
  const fg = opts?.fgRgb ?? [15, 23, 42];
  const border = opts?.borderRgb ?? [37, 99, 235];

  const pixels = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const isBorder = x < 4 || y < 4 || x >= width - 4 || y >= height - 4;
      const col = isBorder ? border : bg;
      const idx = (y * width + x) * 3;
      pixels[idx] = col[0];
      pixels[idx + 1] = col[1];
      pixels[idx + 2] = col[2];
    }
  }

  for (let ci = 0; ci < clean.length; ci += 1) {
    const ch = clean[ci];
    const bitmap = FONT_5X7[ch] ?? FONT_5X7['-'];
    const baseX = padX + ci * (glyphW + gap);
    for (let row = 0; row < 7; row += 1) {
      for (let col = 0; col < 5; col += 1) {
        if (bitmap[row][col] !== '1') continue;
        for (let dy = 0; dy < scale; dy += 1) {
          for (let dx = 0; dx < scale; dx += 1) {
            const px = baseX + col * scale + dx;
            const py = padY + row * scale + dy;
            const idx = (py * width + px) * 3;
            pixels[idx] = fg[0];
            pixels[idx + 1] = fg[1];
            pixels[idx + 2] = fg[2];
          }
        }
      }
    }
  }

  return encodeRgbPng(width, height, pixels);
}

/**
 * Generates a minimal, 100% valid PDF 1.4 document containing a randomized verification token.
 * Uses PDF built-in Helvetica font with exact byte-offset xref table so every PDF parser / LLM reads it cleanly.
 */
export function buildMinimalTestPdfBase64(secretToken: string, extraFact = 'Harbor-7'): string {
  const escPdf = (s: string) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const streamBody = [
    'BT',
    '/F1 18 Tf',
    '54 720 Td',
    `(${escPdf('Model-Check Attachment Verification Document')}) Tj`,
    '0 -32 Td',
    '/F1 14 Tf',
    `(${escPdf(`Document Verification Code: ${secretToken}`)}) Tj`,
    '0 -26 Td',
    `(${escPdf(`Assigned Dispatch Dock: ${extraFact}`)}) Tj`,
    '0 -26 Td',
    `(${escPdf('Status: Verified Synthetic Test Fixture')}) Tj`,
    'ET',
  ].join('\n');

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    `5 0 obj\n<< /Length ${Buffer.byteLength(streamBody, 'utf8')} >>\nstream\n${streamBody}\nendstream\nendobj\n`,
  ];

  const header = '%PDF-1.4\n';
  const offsets: number[] = [0];
  let body = header;
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(body, 'utf8'));
    body += obj;
  }

  const xrefOffset = Buffer.byteLength(body, 'utf8');
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i += 1) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(body + xref + trailer, 'utf8').toString('base64');
}

/**
 * Heuristic check for whether a model response indicates an attachment/image was NOT received
 * (typical symptom of a text-only compatibility translation layer returning HTTP 200 after silently dropping media!).
 */
export function looksLikeSilentAttachmentDrop(text: string): boolean {
  const t = text.toLowerCase();
  return (
    /(no|don't|do not|didn't|did not|cannot|can't|unable to|haven't|have not)\s+(see|find|receive|access|view|read|detect|have)\s+(any\s+|an?\s+|the\s+)?(image|picture|photo|attachment|file|document|pdf)/i.test(t) ||
    /\bno\s+(?:attached\s+)?(?:image|picture|photo|attachment|file|document|pdf)(?:\s+(?:file|document|attachment))?\s+(?:was|is|were|has\s+been)\s+(?:attached|provided|included|received|sent|found|present)/i.test(t) ||
    /(image|picture|attachment|file|document|pdf)\s+(is\s+missing|was\s+not\s+(provided|attached|included|received|sent)|didn't\s+come\s+through|wasn't\s+attached)/i.test(t) ||
    /(没有|未|看不到|无法查看|未收到|没有收到|缺少|未附带).{0,12}(图片|图像|照片|附件|文件|pdf|文档)/i.test(text) ||
    /please\s+(upload|attach|provide|share)\s+(the\s+|an?\s+)?(image|picture|file|pdf|document)/i.test(t)
  );
}

const CODE128_PATTERNS = [
  "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213",
  "221312", "231212", "112232", "122132", "122231", "113222", "123122", "123221", "223211", "221132",
  "221231", "213212", "223112", "312131", "311222", "321122", "321221", "312212", "322112", "322211",
  "212123", "212321", "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
  "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121", "313121", "211331",
  "231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111",
  "314111", "221411", "431111", "111224", "111422", "121124", "121421", "141122", "141221", "112214",
  "112412", "122114", "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
  "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112", "421211", "212141",
  "214121", "412121", "111143", "111341", "131141", "114113", "114311", "411113", "411311", "113141",
  "114131", "311141", "411131", "211412", "211214", "211232", "2331112",
];

export type BarcodeBar = { x: number; width: number };

export function getCode128Bars(value: string): { bars: BarcodeBar[]; width: number } {
  const text = value.trim();
  if (!text) return { bars: [], width: 0 };
  const codes = [104, ...Array.from(text).map((char) => {
    const code = char.charCodeAt(0);
    if (code < 32 || code > 126) throw new Error("Code 128 label supports printable ASCII only.");
    return code - 32;
  })];
  const checksum = codes.reduce((sum, code, index) => sum + (index === 0 ? code : code * index), 0) % 103;
  codes.push(checksum, 106);

  const bars: BarcodeBar[] = [];
  let x = 0;
  for (const code of codes) {
    const pattern = CODE128_PATTERNS[code];
    let black = true;
    for (const char of pattern) {
      const width = Number(char);
      if (black) bars.push({ x, width });
      x += width;
      black = !black;
    }
  }
  return { bars, width: x };
}

const QR_VERSION = 5;
const QR_SIZE = QR_VERSION * 4 + 17;
const QR_DATA_CODEWORDS = 108;
const QR_EC_CODEWORDS = 26;

const gfExp = new Array<number>(512);
const gfLog = new Array<number>(256);
let initializedGf = false;

function initGf() {
  if (initializedGf) return;
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    gfExp[i] = x;
    gfLog[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) gfExp[i] = gfExp[i - 255];
  initializedGf = true;
}

function gfMul(a: number, b: number) {
  if (a === 0 || b === 0) return 0;
  initGf();
  return gfExp[gfLog[a] + gfLog[b]];
}

function rsGenerator(degree: number) {
  initGf();
  let poly = [1];
  for (let i = 0; i < degree; i += 1) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= gfMul(poly[j], gfExp[i]);
      next[j + 1] ^= poly[j];
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data: number[], degree: number) {
  const generator = rsGenerator(degree);
  const result = new Array(degree).fill(0);
  for (const byte of data) {
    const factor = byte ^ result.shift()!;
    result.push(0);
    for (let i = 0; i < degree; i += 1) result[i] ^= gfMul(generator[i], factor);
  }
  return result;
}

function appendBits(bits: number[], value: number, length: number) {
  for (let i = length - 1; i >= 0; i -= 1) bits.push((value >>> i) & 1);
}

function qrDataCodewords(text: string) {
  const bytes = Array.from(new TextEncoder().encode(text));
  if (bytes.length > 106) throw new Error("QR label URL is too long for the built-in version 5 label.");
  const bits: number[] = [];
  appendBits(bits, 0b0100, 4);
  appendBits(bits, bytes.length, 8);
  bytes.forEach((byte) => appendBits(bits, byte, 8));
  appendBits(bits, 0, Math.min(4, QR_DATA_CODEWORDS * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((sum, bit) => (sum << 1) | bit, 0));
  for (let pad = 0xec; data.length < QR_DATA_CODEWORDS; pad = pad === 0xec ? 0x11 : 0xec) data.push(pad);
  return data;
}

function createQrBase() {
  const modules = Array.from({ length: QR_SIZE }, () => Array<boolean | null>(QR_SIZE).fill(null));
  const reserved = Array.from({ length: QR_SIZE }, () => Array<boolean>(QR_SIZE).fill(false));
  const set = (row: number, col: number, value: boolean, isFunction = true) => {
    if (row < 0 || col < 0 || row >= QR_SIZE || col >= QR_SIZE) return;
    modules[row][col] = value;
    if (isFunction) reserved[row][col] = true;
  };
  const finder = (row: number, col: number) => {
    for (let r = -1; r <= 7; r += 1) {
      for (let c = -1; c <= 7; c += 1) {
        const rr = row + r;
        const cc = col + c;
        const inFinder = r >= 0 && r <= 6 && c >= 0 && c <= 6;
        const black = inFinder && (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4));
        set(rr, cc, black);
      }
    }
  };
  finder(0, 0);
  finder(0, QR_SIZE - 7);
  finder(QR_SIZE - 7, 0);
  for (let i = 8; i < QR_SIZE - 8; i += 1) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  const alignment = (centerRow: number, centerCol: number) => {
    for (let r = -2; r <= 2; r += 1) {
      for (let c = -2; c <= 2; c += 1) {
        set(centerRow + r, centerCol + c, Math.max(Math.abs(r), Math.abs(c)) !== 1);
      }
    }
  };
  alignment(30, 30);
  set(4 * QR_VERSION + 9, 8, true);
  for (let i = 0; i < 9; i += 1) {
    if (i !== 6) {
      reserved[8][i] = true;
      reserved[i][8] = true;
    }
  }
  for (let i = 0; i < 8; i += 1) {
    reserved[8][QR_SIZE - 1 - i] = true;
    reserved[QR_SIZE - 1 - i][8] = true;
  }
  return { modules, reserved };
}

function maskBit(mask: number, row: number, col: number) {
  switch (mask) {
    case 0: return (row + col) % 2 === 0;
    case 1: return row % 2 === 0;
    case 2: return col % 3 === 0;
    case 3: return (row + col) % 3 === 0;
    case 4: return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    case 5: return ((row * col) % 2) + ((row * col) % 3) === 0;
    case 6: return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
    default: return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
  }
}

function formatBits(mask: number) {
  let data = (1 << 3) | mask; // L error correction.
  let value = data << 10;
  for (let i = 14; i >= 10; i -= 1) {
    if ((value >>> i) & 1) value ^= 0x537 << (i - 10);
  }
  return ((data << 10) | value) ^ 0x5412;
}

function drawFormat(modules: Array<Array<boolean | null>>, mask: number) {
  const bits = formatBits(mask);
  const bit = (i: number) => Boolean((bits >>> i) & 1);
  for (let i = 0; i <= 5; i += 1) modules[8][i] = bit(i);
  modules[8][7] = bit(6);
  modules[8][8] = bit(7);
  modules[7][8] = bit(8);
  for (let i = 9; i < 15; i += 1) modules[14 - i][8] = bit(i);
  for (let i = 0; i < 8; i += 1) modules[QR_SIZE - 1 - i][8] = bit(i);
  for (let i = 8; i < 15; i += 1) modules[8][QR_SIZE - 15 + i] = bit(i);
}

function placeData(base: ReturnType<typeof createQrBase>, codewords: number[], mask: number) {
  const modules = base.modules.map((row) => row.slice());
  const bits = codewords.flatMap((byte) => Array.from({ length: 8 }, (_, i) => (byte >>> (7 - i)) & 1));
  let index = 0;
  let upward = true;
  for (let col = QR_SIZE - 1; col > 0; col -= 2) {
    if (col === 6) col -= 1;
    for (let i = 0; i < QR_SIZE; i += 1) {
      const row = upward ? QR_SIZE - 1 - i : i;
      for (let c = 0; c < 2; c += 1) {
        const x = col - c;
        if (base.reserved[row][x]) continue;
        let value = Boolean(bits[index++] || 0);
        if (maskBit(mask, row, x)) value = !value;
        modules[row][x] = value;
      }
    }
    upward = !upward;
  }
  drawFormat(modules, mask);
  return modules.map((row) => row.map(Boolean));
}

function penalty(modules: boolean[][]) {
  let score = 0;
  const linePenalty = (line: boolean[]) => {
    let total = 0;
    let runColor = line[0];
    let run = 1;
    for (let i = 1; i < line.length; i += 1) {
      if (line[i] === runColor) run += 1;
      else {
        if (run >= 5) total += 3 + run - 5;
        runColor = line[i];
        run = 1;
      }
    }
    if (run >= 5) total += 3 + run - 5;
    return total;
  };
  modules.forEach((row) => { score += linePenalty(row); });
  for (let col = 0; col < QR_SIZE; col += 1) score += linePenalty(modules.map((row) => row[col]));
  for (let row = 0; row < QR_SIZE - 1; row += 1) {
    for (let col = 0; col < QR_SIZE - 1; col += 1) {
      const v = modules[row][col];
      if (modules[row][col + 1] === v && modules[row + 1][col] === v && modules[row + 1][col + 1] === v) score += 3;
    }
  }
  const patternPenalty = (line: boolean[]) => {
    let total = 0;
    const pattern = [true, false, true, true, true, false, true, false, false, false, false];
    for (let i = 0; i <= line.length - 11; i += 1) {
      const slice = line.slice(i, i + 11);
      if (pattern.every((value, idx) => slice[idx] === value) || pattern.slice().reverse().every((value, idx) => slice[idx] === value)) total += 40;
    }
    return total;
  };
  modules.forEach((row) => { score += patternPenalty(row); });
  for (let col = 0; col < QR_SIZE; col += 1) score += patternPenalty(modules.map((row) => row[col]));
  const dark = modules.flat().filter(Boolean).length;
  const percent = (dark * 100) / (QR_SIZE * QR_SIZE);
  score += Math.floor(Math.abs(percent - 50) / 5) * 10;
  return score;
}

export function getQrMatrix(text: string): boolean[][] {
  const data = qrDataCodewords(text);
  const codewords = [...data, ...rsRemainder(data, QR_EC_CODEWORDS)];
  let best = placeData(createQrBase(), codewords, 0);
  let bestScore = penalty(best);
  for (let mask = 1; mask < 8; mask += 1) {
    const modules = placeData(createQrBase(), codewords, mask);
    const score = penalty(modules);
    if (score < bestScore) {
      best = modules;
      bestScore = score;
    }
  }
  return best;
}

export function qrPath(matrix: boolean[][], margin = 2) {
  const commands: string[] = [];
  matrix.forEach((row, y) => {
    row.forEach((value, x) => {
      if (value) commands.push(`M${x + margin} ${y + margin}h1v1h-1z`);
    });
  });
  return commands.join("");
}

export const qrSvgSize = QR_SIZE + 4;

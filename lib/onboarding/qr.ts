import { EncodeHintType, QRCodeDecoderErrorCorrectionLevel, QRCodeEncoder } from "@zxing/library";

/** One SVG path for a QR code, with the four-module quiet margin scanners need. Drawn on this device: the link goes nowhere else. */
export function qrPath(text: string) {
  const matrix = QRCodeEncoder.encode(text, QRCodeDecoderErrorCorrectionLevel.M, new Map([[EncodeHintType.CHARACTER_SET, "UTF-8"]])).getMatrix();
  const size = matrix.getWidth(), quiet = 4;
  let path = "";
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) if (matrix.get(x, y) === 1) path += `M${x + quiet} ${y + quiet}h1v1h-1z`;
  return { path, size: size + quiet * 2 };
}

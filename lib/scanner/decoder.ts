export type FrameDecoder = (
  video: HTMLVideoElement,
) => Promise<string | undefined>;
const formats = [
  "qr_code",
  "code_128",
  "code_39",
  "code_93",
  "ean_13",
  "ean_8",
  "upc_a",
  "upc_e",
];
type NativeDetector = {
  detect(input: HTMLVideoElement): Promise<{ rawValue: string }[]>;
};
type DetectorConstructor = {
  new (options: { formats: string[] }): NativeDetector;
  getSupportedFormats?(): Promise<string[]>;
};

export class UnsupportedLabelDecoder extends Error {}
export async function softwareDecoder(): Promise<FrameDecoder> {
  if (!document.createElement("canvas").getContext("2d"))
    throw new UnsupportedLabelDecoder("Canvas decoding unavailable");
  const {
    BrowserMultiFormatReader,
    BarcodeFormat,
    DecodeHintType,
    NotFoundException,
    FormatException,
    ChecksumException,
  } = await import("@zxing/library");
  const reader = new BrowserMultiFormatReader(
    new Map([
      [
        DecodeHintType.POSSIBLE_FORMATS,
        formats.map(
          (format) =>
            BarcodeFormat[format.toUpperCase() as keyof typeof BarcodeFormat],
        ),
      ],
    ]),
  );
  return async (video) => {
    try {
      return reader.decode(video).getText();
    } catch (e) {
      if (
        e instanceof NotFoundException ||
        e instanceof FormatException ||
        e instanceof ChecksumException
      )
        return undefined;
      throw e;
    }
  };
}
export async function createFrameDecoder(): Promise<FrameDecoder> {
  const Detector = (
    window as Window & { BarcodeDetector?: DetectorConstructor }
  ).BarcodeDetector;
  if (Detector) {
    try {
      const supported = await Detector.getSupportedFormats?.();
      if (supported && formats.every((format) => supported.includes(format))) {
        const native = new Detector({
          formats: formats.filter((f) => supported.includes(f)),
        });
        let fallback: FrameDecoder | undefined;
        return async (video) => {
          if (fallback) return fallback(video);
          try {
            return (await native.detect(video))[0]?.rawValue;
          } catch {
            fallback = await softwareDecoder();
            return fallback(video);
          }
        };
      }
    } catch {
      /* Some browsers expose the constructor without a working implementation. */
    }
  }
  return softwareDecoder();
}

export type CompressOptions = {
  /** أقصى طول أو عرض بالبكسل (الافتراضي 1600 ممتاز لقراءة الهويات) */
  maxDimension?: number;
  /** جودة البداية من 0 إلى 1 (الافتراضي 0.82) */
  quality?: number;
  /** إذا حُدِّد، تحاول الأداة النزول بالجودة تدريجياً للوصول لهالحجم بالبايت */
  targetMaxBytes?: number;
  /** صيغة الإخراج (JPEG أوسع توافقاً مع الباكند وPillow) */
  outputType?: "image/jpeg" | "image/webp";
  /** أقل حجم لتشغيل الضغط (الافتراضي 200KB) */
  minSizeToCompressBytes?: number;
};

export type CompressResult = {
  file: File;
  compressed: boolean;
  originalSize: number;
  finalSize: number;
};

const COMPRESSIBLE_TYPES = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp"]);

async function detectImageType(file: File): Promise<string | null> {
  const rawType = file.type.toLowerCase();
  if (rawType === "image/x-png") return "image/png";
  if (rawType === "image/jpg" || rawType === "image/pjpeg") return "image/jpeg";
  if (COMPRESSIBLE_TYPES.has(rawType)) return rawType;
  if (rawType && rawType !== "application/octet-stream") return null;

  try {
    const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    if (
      bytes.length >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47
    ) {
      return "image/png";
    }
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return "image/jpeg";
    }
    if (
      bytes.length >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    ) {
      return "image/webp";
    }
  } catch {
    return null;
  }
  return null;
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), type, quality);
  });
}

function replaceExtension(name: string, outputType: string): string {
  const ext = outputType === "image/webp" ? "webp" : "jpg";
  const dot = name.lastIndexOf(".");
  return dot > 0 ? `${name.slice(0, dot)}.${ext}` : `${name}.${ext}`;
}

export async function compressImage(
  file: File,
  options: CompressOptions = {},
): Promise<CompressResult> {
  const {
    maxDimension = 1600,
    quality = 0.82,
    targetMaxBytes,
    outputType = "image/jpeg",
    minSizeToCompressBytes = 200 * 1024,
  } = options;

  const originalSize = file.size;
  if (originalSize < minSizeToCompressBytes) {
    return { file, compressed: false, originalSize, finalSize: originalSize };
  }

  const detectedType = await detectImageType(file);
  if (!detectedType) {
    return { file, compressed: false, originalSize, finalSize: originalSize };
  }

  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const { width, height } = bitmap;
    const scale = Math.min(1, maxDimension / Math.max(width, height));
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return { file, compressed: false, originalSize, finalSize: originalSize };
    }

    if (outputType === "image/jpeg") {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, targetW, targetH);
    }
    ctx.drawImage(bitmap, 0, 0, targetW, targetH);

    let currentQuality = quality;
    let bestBlob = await canvasToBlob(canvas, outputType, currentQuality);

    while (bestBlob && targetMaxBytes && bestBlob.size > targetMaxBytes && currentQuality > 0.45) {
      currentQuality = Number((currentQuality - 0.1).toFixed(2));
      const nextBlob = await canvasToBlob(canvas, outputType, currentQuality);
      if (!nextBlob) break;
      bestBlob = nextBlob;
    }

    if (!bestBlob || bestBlob.size >= originalSize) {
      return { file, compressed: false, originalSize, finalSize: originalSize };
    }

    const compressedFile = new File([bestBlob], replaceExtension(file.name, outputType), {
      type: outputType,
      lastModified: file.lastModified,
    });

    return {
      file: compressedFile,
      compressed: true,
      originalSize,
      finalSize: compressedFile.size,
    };
  } catch {
    return { file, compressed: false, originalSize, finalSize: originalSize };
  } finally {
    bitmap?.close();
  }
}

export async function prepareUploadFile(file: File, options?: CompressOptions): Promise<File> {
  const result = await compressImage(file, options);
  return result.file;
}

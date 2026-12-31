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
  if (!COMPRESSIBLE_TYPES.has(file.type.toLowerCase()) || originalSize < minSizeToCompressBytes) {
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

    // خلفية بيضاء للصور الشفافة (PNG) عند التحويل لـ JPEG
    if (outputType === "image/jpeg") {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, targetW, targetH);
    }
    ctx.drawImage(bitmap, 0, 0, targetW, targetH);

    let currentQuality = quality;
    let bestBlob = await canvasToBlob(canvas, outputType, currentQuality);

    // نزول تدريجي بالجودة لو بدك تلتزم بسقف حجم معيّن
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

/** دالة جاهزة للاستخدام بأي صفحة رفع ملفات بالمشروع */
export async function prepareUploadFile(file: File, options?: CompressOptions): Promise<File> {
  if (!file.type.startsWith("image/")) return file;
  const result = await compressImage(file, options);
  return result.file;
}

export interface QrDecoder {
  kind: 'native' | 'jsqr';
  decode(source: CanvasImageSource, width: number, height: number, still?: boolean): Promise<string | null>;
}

interface BarcodeDetectorLike {
  detect(source: ImageBitmapSource): Promise<Array<{ rawValue?: string }>>;
}
interface BarcodeDetectorCtor {
  new (options?: { formats?: string[] }): BarcodeDetectorLike;
  getSupportedFormats?: () => Promise<string[]>;
}
type JsQr = (data: Uint8ClampedArray, width: number, height: number, options?: { inversionAttempts?: 'dontInvert' | 'onlyInvert' | 'attemptBoth' | 'invertFirst' }) => { data: string } | null;

declare global {
  interface Window {
    jsQR?: JsQr;
  }
}

const JSQR_SRC = '/vendor/jsqr/jsQR.js';
let jsqrLoading: Promise<JsQr> | null = null;

export function loadJsQr(): Promise<JsQr> {
  if (typeof window === 'undefined') return Promise.reject(new Error('No browser'));
  if (window.jsQR) return Promise.resolve(window.jsQR);
  if (!jsqrLoading) {
    jsqrLoading = new Promise<JsQr>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = JSQR_SRC;
      script.async = true;
      script.onload = () => (window.jsQR ? resolve(window.jsQR) : reject(new Error('QR reader did not start')));
      script.onerror = () => {
        jsqrLoading = null;
        reject(new Error('Could not load the QR reader'));
      };
      document.head.appendChild(script);
    });
  }
  return jsqrLoading;
}

async function nativeDetector(): Promise<BarcodeDetectorLike | null> {
  const Ctor = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
  if (!Ctor) return null;
  try {
    if (Ctor.getSupportedFormats) {
      const formats = await Ctor.getSupportedFormats();
      if (!formats.includes('qr_code')) return null;
    }
    return new Ctor({ formats: ['qr_code'] });
  } catch {
    return null;
  }
}

const MAX_LIVE_SIDE = 960;
const MAX_STILL_SIDE = 1600;

export async function createQrDecoder(): Promise<QrDecoder> {
  const native = await nativeDetector();
  if (native) {
    return {
      kind: 'native',
      async decode(source) {
        try {
          const found = await native.detect(source as ImageBitmapSource);
          const text = found.find((f) => typeof f.rawValue === 'string' && f.rawValue)?.rawValue;
          return text ?? null;
        } catch {
          return null;
        }
      },
    };
  }

  const jsQR = await loadJsQr();
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas is not available');
  return {
    kind: 'jsqr',
    async decode(source, width, height, still = false) {
      if (!width || !height) return null;
      const max = still ? MAX_STILL_SIDE : MAX_LIVE_SIDE;
      const scale = Math.min(1, max / Math.max(width, height));
      const w = Math.max(1, Math.round(width * scale));
      const h = Math.max(1, Math.round(height * scale));
      canvas.width = w;
      canvas.height = h;
      ctx.drawImage(source, 0, 0, w, h);
      const image = ctx.getImageData(0, 0, w, h);
      const hit = jsQR(image.data, w, h, { inversionAttempts: still ? 'attemptBoth' : 'dontInvert' });
      return hit && hit.data ? hit.data : null;
    },
  };
}

export async function decodeQrFromFile(decoder: QrDecoder, file: File): Promise<string | null> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      try {
        return await decoder.decode(bitmap, bitmap.width, bitmap.height, true);
      } finally {
        bitmap.close?.();
      }
    } catch {}
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('That file is not a picture we can open'));
      el.src = url;
    });
    return await decoder.decode(img, img.naturalWidth, img.naturalHeight, true);
  } finally {
    URL.revokeObjectURL(url);
  }
}

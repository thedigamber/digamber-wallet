import { useEffect, useRef, useState } from 'react';
import { QrDecoder, createQrDecoder, decodeQrFromFile } from '../core/qrDecode';
import { Btn, Notice, Sheet, Spinner } from '../ui/kit';

export function ScanSheet({ open, onClose, onText }: { open: boolean; onClose: () => void; onText: (text: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const decoderRef = useRef<QrDecoder | null>(null);
  const [state, setState] = useState<'starting' | 'live' | 'blocked' | 'none'>('starting');
  const [note, setNote] = useState<string | null>(null);
  const textRef = useRef(onText);
  textRef.current = onText;

  useEffect(() => {
    if (!open) return;
    let stream: MediaStream | null = null;
    let stopped = false;
    let timer = 0;
    const stop = () => {
      stopped = true;
      window.clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
      stream = null;
    };
    (async () => {
      setState('starting');
      setNote(null);
      const decoderReady = createQrDecoder()
        .then((d) => (decoderRef.current = d))
        .catch(() => null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setState('none');
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' } } });
      } catch (err) {
        const name = err instanceof DOMException ? err.name : '';
        setState(name === 'NotAllowedError' || name === 'SecurityError' ? 'blocked' : 'none');
        return;
      }
      if (stopped) {
        stop();
        return;
      }
      const v = video.current;
      if (!v) return;
      v.srcObject = stream;
      await v.play().catch(() => undefined);
      setState('live');
      const decoder = await decoderReady;
      if (!decoder) {
        setNote('The QR reader could not start. Pick a photo of the code instead.');
        return;
      }
      const tick = async () => {
        if (stopped) return;
        if (v.readyState >= 2) {
          const text = await decoder.decode(v, v.videoWidth, v.videoHeight);
          if (text && !stopped) {
            stop();
            textRef.current(text);
            return;
          }
        }
        timer = window.setTimeout(tick, 180);
      };
      tick();
    })();
    return stop;
  }, [open]);

  const pick = async (f: File | undefined) => {
    if (!f) return;
    setNote(null);
    try {
      const decoder = decoderRef.current ?? (decoderRef.current = await createQrDecoder());
      const text = await decodeQrFromFile(decoder, f);
      if (text) textRef.current(text);
      else setNote('No QR code was found in that photo.');
    } catch {
      setNote('That photo could not be read.');
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title="Scan a QR code">
      <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-black">
        <video ref={video} playsInline muted className="h-full w-full object-cover" />
        {state === 'starting' && (
          <div className="absolute inset-0 flex items-center justify-center text-muted">
            <Spinner size={26} />
          </div>
        )}
        {state === 'live' && <div className="pointer-events-none absolute inset-[18%] rounded-2xl border-2 border-white/70" aria-hidden="true" />}
        {(state === 'blocked' || state === 'none') && (
          <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-[15px] leading-[1.5] text-muted">
            {state === 'blocked' ? 'Camera access is off for this site. Allow the camera in your browser settings, or pick a photo of the code.' : 'This device has no camera we can use. Pick a photo of the code instead.'}
          </div>
        )}
      </div>
      {note && (
        <Notice tone="warn" className="mt-3">
          {note}
        </Notice>
      )}
      <input ref={file} type="file" accept="image/*" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
      <Btn kind="line" className="mt-4" onClick={() => file.current?.click()}>
        Pick a photo of the code
      </Btn>
    </Sheet>
  );
}

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { QrDecoder, createQrDecoder, decodeQrFromFile } from '../core/qrDecode';
import { nativeOf, sameAsset, type Asset } from '../chain/assets';
import { parsePayment } from '../chain/uri';
import { useHoldings } from '../app/holdings';
import { useNav } from '../app/nav';
import { useConnect } from '../connect/context';
import { pairingUri } from '../connect/link';
import { Button, Notice, Sheet, Spinner, useToast } from '../ui/kit';
import { haptic } from '../ui/motion';

export function ScanSheet({ open, onClose, onText }: { open: boolean; onClose: () => void; onText?: (text: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const decoderRef = useRef<QrDecoder | null>(null);
  const [state, setState] = useState<'starting' | 'live' | 'blocked' | 'none'>('starting');
  const [note, setNote] = useState<string | null>(null);
  const [hit, setHit] = useState(false);
  const nav = useNav();
  const h = useHoldings();
  const { connector } = useConnect();
  const toast = useToast();

  const handle = (text: string) => {
    haptic('success');
    setHit(true);
    window.setTimeout(() => {
      setHit(false);
      if (onText) {
        onText(text);
        return;
      }
      if (pairingUri(text)) {
        onClose();
        connector.pair(text, false).catch(() => undefined);
        return;
      }
      const req = parsePayment(text);
      if (!req) {
        toast.show('This code is not a wallet address or an app connection.', 'error');
        return;
      }
      onClose();
      let asset: Asset | undefined;
      if (req.nets.length === 1) {
        const net = req.nets[0];
        asset = req.token ? h.holdings.find((x) => x.asset.net === net && x.asset.address && sameAsset(x.asset, { net, address: req.token as string }))?.asset : nativeOf(net);
      }
      nav.push({ name: 'send', asset, to: req.address, amount: req.amount });
    }, 260);
  };
  const handleRef = useRef(handle);
  handleRef.current = handle;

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
            handleRef.current(text);
            return;
          }
        }
        timer = window.setTimeout(tick, 160);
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
      if (text) handleRef.current(text);
      else setNote('No QR code was found in that photo.');
    } catch {
      setNote('That photo could not be read.');
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title="Scan a QR code">
      <div className="relative aspect-square w-full overflow-hidden rounded-[24px] bg-black">
        <video ref={video} playsInline muted className="h-full w-full object-cover" />
        {state === 'starting' && (
          <div className="absolute inset-0 flex items-center justify-center text-white/60">
            <Spinner size={26} />
          </div>
        )}
        {state === 'live' && (
          <motion.div
            aria-hidden="true"
            className="pointer-events-none absolute inset-[17%]"
            animate={hit ? { scale: 0.92, opacity: 1 } : { scale: [1, 1.025, 1], opacity: 1 }}
            transition={hit ? { type: 'spring', stiffness: 500, damping: 24 } : { duration: 2.4, repeat: Infinity, ease: 'easeInOut' }}
          >
            {['left-0 top-0 border-l-[3px] border-t-[3px] rounded-tl-[22px]', 'right-0 top-0 border-r-[3px] border-t-[3px] rounded-tr-[22px]', 'left-0 bottom-0 border-l-[3px] border-b-[3px] rounded-bl-[22px]', 'right-0 bottom-0 border-r-[3px] border-b-[3px] rounded-br-[22px]'].map((c) => (
              <span key={c} className={`absolute h-10 w-10 ${hit ? 'border-[#3ddc97]' : 'border-white'} ${c}`} />
            ))}
          </motion.div>
        )}
        <AnimatePresence>
          {hit && <motion.div className="absolute inset-0 bg-white" initial={{ opacity: 0.5 }} animate={{ opacity: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.35 }} />}
        </AnimatePresence>
        {(state === 'blocked' || state === 'none') && (
          <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-[15px] leading-[1.5] text-white/70">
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
      <Button kind="secondary" size="md" className="mt-4" onClick={() => file.current?.click()}>
        Pick a photo of the code
      </Button>
    </Sheet>
  );
}

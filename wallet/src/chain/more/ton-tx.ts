import { begin, cellHash, commentCell, readBoc, toBoc, type Cell } from './cell';
import { b64, hex, type Bytes } from './bin';
import { edPub, edSign } from './crypt';
import { tonText } from './addr';

const CODE =
  'te6cckECFAEAAtQAART/APSkE/S88sgLAQIBIAIPAgFIAwYC5tAB0NMDIXGwkl8E4CLXScEgkl8E4ALTHyGCEHBsdWe9IoIQZHN0cr2wkl8F4AP6QDAg+kQByMoHy//J0O1E0IEBQNch9AQwXIEBCPQKb6Exs5JfB+AF0z/IJYIQcGx1Z7qSODDjDQOCEGRzdHK6kl8G4w0EBQB4AfoA9AQw+CdvIjBQCqEhvvLgUIIQcGx1Z4MesXCAGFAEywUmzxZY+gIZ9ADLaRfLH1Jgyz8gyYBA+wAGAIpQBIEBCPRZMO1E0IEBQNcgyAHPFvQAye1UAXKwjiOCEGRzdHKDHrFwgBhQBcsFUAPPFiP6AhPLassfyz/JgED7AJJfA+ICASAHDgIBIAgNAgFYCQoAPbKd+1E0IEBQNch9AQwAsjKB8v/ydABgQEI9ApvoTGACASALDAAZrc52omhAIGuQ64X/wAAZrx32omhAEGuQ64WPwAARuMl+1E0NcLH4AFm9JCtvaiaECAoGuQ+gIYRw1AgIR6STfSmRDOaQPp/5g3gSgBt4EBSJhxWfMYQE+PKDCNcYINMf0x/THwL4I7vyZO1E0NMf0x/T//QE0VFDuvKhUVG68qIF+QFUEGT5EPKj+AAkpMjLH1JAyx9SMMv/UhD0AMntVPgPAdMHIcAAn2xRkyDXSpbTB9QC+wDoMOAhwAHjACHAAuMAAcADkTDjDQOkyMsfEssfy/8QERITAG7SB/oA1NQi+QAFyMoHFcv/ydB3dIAYyMsFywIizxZQBfoCFMtrEszMyXP7AMhAFIEBCPRR8qcCAHCBAQjXGPoA0z/IVCBHgQEI9FHyp4IQbm90ZXB0gBjIywXLAlAGzxZQBPoCFMtqEssfyz/Jc/sAAgBsgQEI1xj6ANM/MFIkgQEI9Fnyp4IQZHN0cnB0gBjIywXLAlAFzxZQA/oCE8tqyx8Syz/Jc/sAAAr0AMntVAj45Sg=';

const SUBWALLET = 698983191;

export interface TonMessage {
  to: { wc: number; hash: Uint8Array };
  amount: bigint;
  bounce: boolean;
  body?: Cell | null;
  init?: Cell | null;
  mode?: number;
}

let code: Cell | null = null;

export function tonInit(pub: Uint8Array): Cell {
  if (!code) code = readBoc(CODE);
  const data = begin().uint(0, 32).uint(SUBWALLET, 32).bytes(pub).bit(0).end();
  return begin().bit(0).bit(0).maybe(code).maybe(data).bit(0).end();
}

export function tonAddressOf(pub: Uint8Array): string {
  return tonText({ wc: 0, hash: cellHash(tonInit(pub)) }, false);
}

function internal(m: TonMessage): Cell {
  const b = begin().bit(0).bit(1).bit(m.bounce).bit(0).address(null).address(m.to).coins(m.amount).bit(0).coins(0n).coins(0n).uint(0, 64).uint(0, 32);
  if (m.init) b.bit(1).bit(1).ref(m.init);
  else b.bit(0);
  const body = m.body ?? begin().end();
  if (b.left - 1 < body.len || body.refs.length + (m.init ? 1 : 0) > 4) b.bit(1).ref(body);
  else b.bit(0).slice(body);
  return b.end();
}

export function tonExternal(opts: { secret: Uint8Array; seqno: number; until: number; deploy: boolean; messages: TonMessage[]; fake?: boolean }): { boc: Bytes; hash: string; body: Cell; init: Cell | null } {
  if (!opts.messages.length || opts.messages.length > 4) throw new Error('One to four transfers at a time.');
  const pub = edPub(opts.secret);
  const init = tonInit(pub);
  const w = begin().uint(SUBWALLET, 32).uint(opts.until, 32).uint(opts.seqno, 32).uint(0, 8);
  for (const m of opts.messages) w.uint(m.mode ?? 3, 8).ref(internal(m));
  const order = w.end();
  const sig = opts.fake ? new Uint8Array(64) : edSign(cellHash(order), opts.secret);
  const body = begin().bytes(sig).slice(order).end();
  const e = begin().uint(2, 2).address(null).address({ wc: 0, hash: cellHash(init) }).coins(0n);
  if (opts.deploy) e.bit(1).bit(1).ref(init);
  else e.bit(0);
  e.bit(1).ref(body);
  const msg = e.end();
  const norm = begin().uint(2, 2).address(null).address({ wc: 0, hash: cellHash(init) }).coins(0n).bit(0).bit(1).ref(body).end();
  return { boc: toBoc(msg), hash: hex(cellHash(norm)), body, init: opts.deploy ? init : null };
}

export function jettonBody(opts: { amount: bigint; to: { wc: number; hash: Uint8Array }; back: { wc: number; hash: Uint8Array }; forward: bigint; note?: string | null; payload?: Cell | null; queryId?: bigint }): Cell {
  const b = begin().uint(0x0f8a7ea5, 32).uint(opts.queryId ?? 0n, 64).coins(opts.amount).address(opts.to).address(opts.back).bit(0).coins(opts.forward);
  const p = opts.payload ?? (opts.note ? commentCell(opts.note) : null);
  if (p) b.bit(1).ref(p);
  else b.bit(0);
  return b.end();
}

export function bocText(b: Bytes): string {
  return b64(b);
}

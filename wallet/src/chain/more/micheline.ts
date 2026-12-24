import { be, concat, unhex, utf8, type Bytes } from './bin';

export type Mich = Mich[] | { int?: string; string?: string; bytes?: string; prim?: string; args?: Mich[]; annots?: string[] };

const WORDS = 'parameter storage code False Elt Left None Pair Right Some True Unit PACK UNPACK BLAKE2B SHA256 SHA512 ABS ADD AMOUNT AND BALANCE CAR CDR CHECK_SIGNATURE COMPARE CONCAT CONS CREATE_ACCOUNT CREATE_CONTRACT IMPLICIT_ACCOUNT DIP DROP DUP EDIV EMPTY_MAP EMPTY_SET EQ EXEC FAILWITH GE GET GT HASH_KEY IF IF_CONS IF_LEFT IF_NONE INT LAMBDA LE LEFT LOOP LSL LSR LT MAP MEM MUL NEG NEQ NIL NONE NOT NOW OR PAIR PUSH RIGHT SIZE SOME SOURCE SENDER SELF STEPS_TO_QUOTA SUB SWAP TRANSFER_TOKENS SET_DELEGATE UNIT UPDATE XOR ITER LOOP_LEFT ADDRESS CONTRACT ISNAT CAST RENAME bool contract int key key_hash lambda list map big_map nat option or pair set signature string bytes mutez timestamp unit operation address SLICE DIG DUG EMPTY_BIG_MAP APPLY chain_id CHAIN_ID LEVEL SELF_ADDRESS never NEVER UNPAIR VOTING_POWER TOTAL_VOTING_POWER KECCAK SHA3 PAIRING_CHECK bls12_381_g1 bls12_381_g2 bls12_381_fr sapling_state sapling_transaction_deprecated SAPLING_EMPTY_STATE SAPLING_VERIFY_UPDATE ticket TICKET_DEPRECATED READ_TICKET SPLIT_TICKET JOIN_TICKETS GET_AND_UPDATE chest chest_key OPEN_CHEST VIEW view constant SUB_MUTEZ tx_rollup_l2_address MIN_BLOCK_TIME sapling_transaction EMIT Lambda_rec LAMBDA_REC TICKET BYTES NAT Ticket IS_IMPLICIT_ACCOUNT INDEX_ADDRESS GET_ADDRESS_INDEX'.split(' ');
const CODE = new Map(WORDS.map((w, i) => [w, i]));
const POINTS = ['default', 'root', 'do', 'set_delegate', 'remove_delegate', 'deposit', 'stake', 'unstake', 'finalize_unstake', 'set_delegate_parameters'];

function sized(b: Uint8Array): Bytes {
  return concat(be(b.length, 4), b);
}

function whole(text: string): number[] {
  if (!/^-?\d{1,400}$/.test(text)) throw new Error('Bad number');
  const minus = text.startsWith('-');
  let n = BigInt(minus ? text.slice(1) : text);
  const out: number[] = [];
  let b = Number(n & 0x3fn) | (minus ? 0x40 : 0);
  n >>= 6n;
  while (n > 0n) {
    out.push(b | 0x80);
    b = Number(n & 0x7fn);
    n >>= 7n;
  }
  out.push(b);
  return out;
}

export function forgeValue(v: Mich, depth = 0): Bytes {
  if (depth > 200) throw new Error('Too deep');
  if (Array.isArray(v)) return concat([2], sized(concat(...v.map((x) => forgeValue(x, depth + 1)))));
  if (!v || typeof v !== 'object') throw new Error('Bad value');
  if (typeof v.prim === 'string') {
    const code = CODE.get(v.prim);
    if (code === undefined) throw new Error('Unknown word');
    const args = v.args ?? [];
    const notes = v.annots ?? null;
    if (!Array.isArray(args) || (notes && !Array.isArray(notes))) throw new Error('Bad value');
    const body = concat(...args.map((x) => forgeValue(x, depth + 1)));
    const tail = notes ? sized(utf8(notes.join(' '))) : null;
    if (args.length > 2) return concat([9, code], sized(body), tail ?? be(0, 4));
    return concat([3 + args.length * 2 + (tail ? 1 : 0), code], body, tail ?? []);
  }
  if (typeof v.int === 'string') return concat([0], whole(v.int));
  if (typeof v.string === 'string') return concat([1], sized(utf8(v.string)));
  if (typeof v.bytes === 'string' && /^([0-9a-f]{2})*$/i.test(v.bytes)) return concat([10], sized(unhex(v.bytes.toLowerCase())));
  throw new Error('Bad value');
}

export function forgeCall(point: string, value: Mich): Bytes {
  if (point === 'default' && !Array.isArray(value) && value.prim === 'Unit' && !value.args?.length && !value.annots?.length) return new Uint8Array([0]);
  const at = POINTS.indexOf(point);
  const name = utf8(point);
  if (at < 0 && (!name.length || name.length > 31)) throw new Error('Bad entry point');
  return concat([0xff], at >= 0 ? [at] : concat([0xff, name.length], name), sized(forgeValue(value)));
}

export function pairOf(v: Mich, n: number): Mich[] | null {
  const parts = Array.isArray(v) ? v : v.prim === 'Pair' ? (v.args ?? []) : null;
  if (!parts || parts.length < 2) return null;
  if (parts.length === n) return parts;
  if (parts.length > n) return [...parts.slice(0, n - 1), { prim: 'Pair', args: parts.slice(n - 1) }];
  const rest = pairOf(parts[parts.length - 1], n - parts.length + 1);
  return rest ? [...parts.slice(0, -1), ...rest] : null;
}

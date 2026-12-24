import { network, type Network } from '../chain/networks';

export const EVM_NATIVE = '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE';
export const EVM_ZERO = '0x0000000000000000000000000000000000000000';
export const SOL_NATIVE = '11111111111111111111111111111111';
export const WSOL = 'So11111111111111111111111111111111111111112';
export const TRX_NATIVE = 'T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb';
export const SUI_COIN = '0x2::sui::SUI';
export const SUI_LONG = '0x0000000000000000000000000000000000000000000000000000000000000002::sui::SUI';

export function family(net: string): Network['family'] | null {
  return network(net)?.family ?? null;
}

export function isEvm(net: string): boolean {
  return /^\d+$/.test(net);
}

function table(text: string): ReadonlyMap<string, string> {
  return new Map(
    text
      .trim()
      .split(/\s+/)
      .map((x) => x.split('=') as [string, string]),
  );
}

const same = (ids: string) => ids.trim().split(/\s+/).map((x) => `${x}=${x}`).join(' ');

export const LIFI = table(`${same('1 10 14 25 30 40 50 56 88 100 130 137 143 146 196 252 324 480 747 988 999 1088 1329 1480 1776 1868 2020 2818 4326 4663 5000 5031 5042 8217 8453 9745 13371 16661 33139 34443 42161 42170 42220 42793 43111 43114 57073 59144 80094 98866 534352 747474')} sol=1151111081099710 btc=20000000000001 sui=9270000000000000 zec=20000000000005 tron=728126428`);

export const SYMBIOSIS = table(`${same('1 10 25 30 40 56 100 130 137 143 146 169 196 204 252 288 324 988 999 1088 1329 1868 4200 4663 5000 5042 8453 9745 33139 34443 42161 43114 59144 80094 167000 534352 747474')} btc=3652501241 bch=14500145 doge=300003 ltc=200002 sol=5426 ton=85918 tron=728126428 xrp=14400144 zec=13300133`);

export const DEBRIDGE = table(`${same('1 10 56 137 4663 5042 8453 42161 43114 59144')} sol=7565164 25=100000019 999=100000022 tron=100000026 1776=100000029 143=100000030`);

export const ACROSS = table(same('1 10 56 130 137 143 324 480 999 4326 8453 9745 34443 42161 57073 59144 534352 7777777 1868'));

export const KYBER = table('42161=arbitrum 5042=arc 43114=avalanche 8453=base 80094=berachain 81457=blast 56=bsc 199=bttc 25=cronos 1=ethereum 42793=etherlink 250=fantom 252=fraxtal 999=hyperevm 57073=ink 59144=linea 5000=mantle 4326=megaeth 143=monad 10=optimism 9745=plasma 137=polygon 4663=robinhood 2020=ronin 534352=scroll 146=sonic 130=unichain 324=zksync');

export const VELORA = table(same('1 10 56 100 130 137 146 8453 9745 42161 43114'));

export const OPENOCEAN = table('1=eth 56=bsc 137=polygon 100=xdai 43114=avax 250=fantom 42161=arbitrum 10=optimism 1088=metis 25=cronos 8453=base 59144=linea 324=zksync 169=manta 534352=scroll 81457=blast 34443=mode 5000=mantle 1329=sei 146=sonic 130=unichain 80094=bera 999=hyperevm 9745=plasma 143=monad 42220=celo 14=flare');

export const COW = table('1=mainnet 56=bnb 100=xdai 137=polygon 8453=base 9745=plasma 42161=arbitrum_one 43114=avalanche 57073=ink 59144=linea');

export const RELAY = table(`${same('1 10 25 56 100 130 137 143 146 169 196 252 288 324 480 747 988 999 1088 1329 1868 2020 2741 4326 4663 5000 5042 5031 7000 8453 9745 33139 34443 42161 42170 42220 42793 43111 43114 48900 57073 59144 60808 80094 81457 98866 167000 534352 747474 7777777')} sol=792703809 btc=8253038 tron=728126428 ton=224235520`);

export const ZEROX = table(same('1 10 56 100 130 137 143 146 480 999 2741 5000 8453 9745 34443 42161 43114 57073 59144 80094 534352'));

export const INTENTS = table('near=near zec=zec 8453=base 1=eth 2741=abs sui=sui btc=btc sol=sol 42161=arb doge=doge xrp=xrp 100=gnosis 80094=bera 56=bsc 143=monad 196=xlayer 9745=plasma 137=pol tron=tron ton=ton 10=op 43114=avax xlm=stellar ada=cardano apt=aptos ltc=ltc bch=bch dash=dash 4663=hood 534352=scroll move=movement');

export const THOR = table('43114=AVAX 8453=BASE bch=BCH 56=BSC btc=BTC doge=DOGE 1=ETH atom=GAIA ltc=LTC sol=SOL tron=TRON xrp=XRP zec=ZEC rune=THOR');

export const MAYA = table('btc=BTC 1=ETH dash=DASH kuji=KUJI rune=THOR 42161=ARB zec=ZEC cacao=MAYA');

export const FLIP = table('btc=Bitcoin 1=Ethereum 42161=Arbitrum sol=Solana dot=Assethub tron=Tron 56=Bsc');

export function code(map: ReadonlyMap<string, string>, net: string): string | null {
  return map.get(net) ?? null;
}

export function onBoth(map: ReadonlyMap<string, string>, a: { net: string }, b: { net: string }): boolean {
  return map.has(a.net) && map.has(b.net);
}

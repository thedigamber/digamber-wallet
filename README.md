<div align="center">

<a href="https://wallet.digamber.in">
  <img src="./docs/assets/hero-banner.svg" alt="Digamber Wallet Open-Source Banner" width="100%" />
</a>

<br />

<a href="https://wallet.digamber.in"><img src="https://img.shields.io/badge/Live_Wallet-wallet.digamber.in-be123c?style=for-the-badge&logoColor=white" alt="Digamber Wallet Live" /></a>
<a href="https://www.digamber.in"><img src="https://img.shields.io/badge/Digamber-www.digamber.in-c99532?style=for-the-badge&logoColor=white" alt="Digamber website" /></a>
<a href="./SECURITY.md"><img src="https://img.shields.io/badge/Audit-752_Files_Byte_Matched-12985a?style=for-the-badge&logoColor=white" alt="752 Files Verified" /></a>
<a href="https://t.me/DigamberVault"><img src="https://img.shields.io/badge/Telegram-@DigamberVault-161b26?style=for-the-badge&logo=telegram&logoColor=26A5E4" alt="Telegram" /></a>
<a href="https://www.youtube.com/@digambervault"><img src="https://img.shields.io/badge/YouTube-@digambervault-161b26?style=for-the-badge&logo=youtube&logoColor=FF0000" alt="YouTube" /></a>
<a href="./LICENSE"><img src="https://img.shields.io/badge/License-GPL--3.0--only-0a0e17?style=for-the-badge" alt="GPL-3.0-only" /></a>

</div>

---

This is the source code of **Digamber Wallet**, the web wallet at **[wallet.digamber.in](https://wallet.digamber.in)**. It holds **Bitcoin**, **Ethereum**, **Solana**, **TRON**, **TON**, **XRP**, **BNB**, and **10,000+ tokens across 139 networks**, and swaps any coin for any other. The wallet creates your recovery phrase and private keys on your own device, encrypts them there, and keeps them there — they are never sent to Digamber's servers.

Digamber has two interfaces. **Digamber Wallet** (this code) is for coins under your own keys and needs no account. **Digamber Vault** ([www.digamber.in](https://www.digamber.in)) holds a USDT balance for its users, with P2P trading, a marketplace and an API; its code is not in this repository.

This repository lets anyone, person or AI, independently verify two things:

1. **What the code does** with your recovery phrase and private keys.
2. **That the files served live at `wallet.digamber.in`** are built from this exact source tree.

---

## Check That the Live Wallet Matches This Code

You need **Node.js 20+** and `npm` (tested with Node.js 22).

```bash
git clone https://github.com/thedigamber/digamber-wallet.git
cd digamber-wallet
npm ci
npm run build
npm run verify
```

`npm run verify` downloads every file of the live wallet at `https://wallet.digamber.in` and compares its SHA-256 hash against your local build. When everything matches, the last line is:

```text
All 752 files served by https://wallet.digamber.in are byte-for-byte the same as this build.
```

> [!NOTE]
> If a file differs, is missing, or the live page loads anything absent from this build, `verify.mjs` prints the mismatch and exits with an error. To check another server, pass its URL: `node scripts/verify.mjs https://example.com`.
>
> The build is deterministic: `package-lock.json` pins every dependency version, Vite names every output bundle by content hash, and `.gitattributes` keeps line endings uniform on Windows, macOS, and Linux. The short intro film (`/media/` on the live site) runs no code and is excluded from the bundle check.

---

## Security & Architecture Overview

<div align="center">
  <img src="./docs/assets/architecture.svg" alt="Digamber Wallet Client-Side Security Architecture" width="100%" />
</div>

---

## Supported Networks & Derivation Paths

<div align="center">
  <img src="./docs/assets/networks.svg" alt="139 Built-In Networks and Their Derivation Paths" width="100%" />
</div>

More than 2,000 other EVM networks can be added in *Settings > Networks* from a public list that is part of this code ([`wallet/public/networks/evm.json`](wallet/public/networks/evm.json), made from [ethereum-lists/chains](https://github.com/ethereum-lists/chains)), and any other one by its RPC address.

---

## What Is in This Repository

| Path | Purpose |
| :--- | :--- |
| `wallet/` | Complete client-side wallet web app served at [wallet.digamber.in](https://wallet.digamber.in) (React, TypeScript, Vite) |
| `scripts/verify.mjs` | Downloads live files from `wallet.digamber.in` and verifies byte-for-byte match against your local build |
| `android/WalletKeys.kt` | Code in Digamber's Android app protecting the fingerprint unlock key inside Android Keystore |
| `android/WalletBundle.kt` | Code in the Android app that serves the wallet built into the app at `https://wallet.digamber.in` |
| `android/WalletNet.kt`, `android/WalletHosts.kt` | Code in the Android app that lets the wallet reach swap and blockchain services itself, and the fixed list of these services |
| `android/PayPage.kt`, `android/fill_address.js` | The screen that shows a payment company's page inside the Android app, and the script that puts your address into it |
| `android/WalletLinks.kt` | The links of other apps that the Android app passes to the wallet |
| `windows/wallet.rs`, `windows/wallet_hosts.rs`, `windows/webview2.rs`, `windows/pay.rs`, `windows/fill_address.js` | The same parts in Digamber's Windows app |
| `package-lock.json` | Pins the exact version of every npm dependency for deterministic reproducible builds |
| `SECURITY.md` | Security reporting policy and independent audit instructions |
| `LICENSE`, `LICENSE-EXCEPTION` | GNU GPL version 3, and an added permission to combine this code with the WalletConnect libraries |

*The website www.digamber.in (Digamber Vault) and the servers are not part of this repository.*

---

## Where to Audit (File-by-File Map)

| Question | Answer | Source |
| :--- | :--- | :--- |
| **How is the recovery phrase made?** | 12 English words (BIP-39) from 128 bits of entropy via browser `crypto.getRandomValues`. | [`wallet/src/core/phrase.ts`](wallet/src/core/phrase.ts), [`wallet/src/core/bytes.ts`](wallet/src/core/bytes.ts) |
| **Which derivation paths are used?** | Standard paths matching Trust Wallet, MetaMask, and Phantom: EVM `m/44'/60'/0'/0/0`, BTC `m/84'/0'/0'/0/0` (native SegWit), LTC `m/84'/2'/0'/0/0`, DOGE `m/44'/3'/0'/0/0`, TRON `m/44'/195'/0'/0/0`, Solana `m/44'/501'/0'` (plus Phantom `m/44'/501'/0'/0'` auto-scan & switch in Settings). Every other network uses the path of Trust Wallet, or the coin type of the Cosmos chain registry for Cosmos networks; the picture above and the two files list them. | [`wallet/src/core/keys.ts`](wallet/src/core/keys.ts), [`wallet/src/core/more-keys.ts`](wallet/src/core/more-keys.ts), [`wallet/src/chain/networks.ts`](wallet/src/chain/networks.ts) |
| **How is the wallet stored?** | Password stretched with `PBKDF2-SHA256` (600,000 rounds) into an `AES-256-GCM` key. Only ciphertext is saved in IndexedDB. | [`wallet/src/core/seal.ts`](wallet/src/core/seal.ts), [`wallet/src/core/idb.ts`](wallet/src/core/idb.ts) |
| **How are transactions signed?** | Strictly in the browser: EVM with `ethers`, BTC/LTC/DOGE with `@scure/btc-signer`, Solana with `ed25519` (`@noble/curves`), TRON with `secp256k1` (`ethers`), and every other network with its own small module in `chain/more/` on top of `@noble/curves`. Only signed transactions leave the device. | [`wallet/src/chain/evm.ts`](wallet/src/chain/evm.ts), [`wallet/src/chain/utxo.ts`](wallet/src/chain/utxo.ts), [`wallet/src/chain/sol.ts`](wallet/src/chain/sol.ts), [`wallet/src/chain/tron.ts`](wallet/src/chain/tron.ts), [`wallet/src/chain/more/`](wallet/src/chain/more/) |
| **Where does the app send data?** | To its own origin (`/api/...`): `/api/rpc/<chainId>`, `/api/sol`, `/api/utxo/...`, `/api/tron/...`, `/api/prices/...`, `/api/logo/...`, `/api/ramp`, `/api/gasless/56`, `/api/go/<service>/...` (swap services and the newer networks) and `/api/own-rpc` (networks you added yourself). `/api/go` passes a request on only to a fixed list of services and paths, which is part of this code (`services.json`). The server sees your addresses and your IP address; the services behind it see your addresses but not your IP address (one swap service, StealthEX, asks for it; it is off unless Digamber turns it on). Two features also talk to Reown directly, so Reown sees your IP address: **Buy** (`rpc.walletconnect.org`) and **connected apps** (`relay.walletconnect.org`, `verify.walletconnect.org`); both are explained below. In Digamber's apps for Android and Windows, the wallet asks most swap services for their price directly, and when Digamber's server does not answer, it sends every other request straight to the public services behind it too (blockchain nodes, block explorers, coins.llama.fi and Binance for prices, Trust Wallet's public logo files, open.er-api.com for currency rates). Dogecoin, Bitcoin Cash, Dash and Zcash are then read from public coin servers (Electrum servers) over encrypted WebSockets. It does all this only with a fixed list of addresses and without cookies; those services then also see your IP address. The RPC address of a network you added yourself is reached the same way, for JSON-RPC calls only. | [`wallet/src/app/api.ts`](wallet/src/app/api.ts), [`wallet/src/chain/rpc.ts`](wallet/src/chain/rpc.ts), [`wallet/src/net/`](wallet/src/net/), [`wallet/src/net/services.json`](wallet/src/net/services.json), [`wallet/src/net/electrum.json`](wallet/src/net/electrum.json), [`android/WalletNet.kt`](android/WalletNet.kt), [`windows/wallet.rs`](windows/wallet.rs) |
| **What happens when I swap?** | The wallet asks many swap services at once (LI.FI, NEAR Intents, THORChain, Chainflip, Symbiosis, deBridge, Across, KyberSwap, Velora, OpenOcean, CoW Swap, Jupiter, Raydium, Skip Go, swap.coffee, STON.fi, Exolix, the exchanges built into Stellar and the XRP Ledger, and others) and ranks their offers by what you get after the network fee. When you pick one, it asks that service for a fresh transaction and does not trust it: it reads what the transaction would spend, send and permit, runs it against the network first where the network allows that, and refuses it when it would take more than the amount you typed or give you less than the review shows. A token permission is given for exactly the amount of the swap. Then the transaction is signed on your device. Digamber never holds the coins and adds no fee. | [`wallet/src/swap/quotes.ts`](wallet/src/swap/quotes.ts), [`wallet/src/swap/run.ts`](wallet/src/swap/run.ts), [`wallet/src/swap/check.ts`](wallet/src/swap/check.ts), [`wallet/src/swap/services/`](wallet/src/swap/services/) |
| **What happens when I buy?** | Payment companies sell you the coins; Digamber never receives the money. The wallet finds your country by itself (SIM card in the Android app, otherwise your connection or time zone) and asks Reown for live offers with your country, currency, amount, coin and receiving address. BitPay is offered too and, in Digamber's apps, Onramp.money, Alchemy Pay and Changelly. You never type your address: it is part of the request or the link or, in the apps, the app puts it into the address field of the company's page. A company that cannot be given the address this way in a browser is not shown there. Page addresses are fixed in this code, except those of live offers, which come from Reown and must be `https`. In the apps the company's page opens on a screen of its own that has no access to the wallet. | [`wallet/src/ramp/quotes.ts`](wallet/src/ramp/quotes.ts), [`wallet/src/ramp/pages.ts`](wallet/src/ramp/pages.ts), [`wallet/src/ramp/market.ts`](wallet/src/ramp/market.ts), [`android/PayPage.kt`](android/PayPage.kt), [`windows/pay.rs`](windows/pay.rs) |
| **What happens when I sell?** | The wallet opens the page of a company that works in your country: Onramp.money, MoonPay, Ramp Network, Paybis or Alchemy Pay. These links are fixed in this code and carry the coin and, for some companies, your country and currency. You then send the coins yourself, like any other payment. Digamber's server (`/api/ramp`) only says which companies are open in each country; without it the wallet uses its own list (`/ramp/markets.json`). | [`wallet/src/ramp/sell.ts`](wallet/src/ramp/sell.ts), [`wallet/src/screens/sell.tsx`](wallet/src/screens/sell.tsx) |
| **What can an app do that I connect?** | It sees the addresses you share and can ask for signatures and transactions; nothing is signed until you confirm. The wallet reads every request itself before you see it: who gets what, approvals and their limits, permissions and payments hidden in signatures and, where the network allows it, the result of a trial run. It refuses blind signatures (`eth_sign`), requests that would hand over the account, and requests for an address that is not in this wallet. It reads the requests of Ethereum and every EVM network, Bitcoin, Solana, TRON, TON, XRP Ledger, Sui, NEAR, Polkadot, Stellar, Algorand, Tezos, MultiversX, VeChain, Stacks and the Cosmos networks; what it cannot read completely, it says so. | [`wallet/src/connect/asks.ts`](wallet/src/connect/asks.ts), [`wallet/src/connect/decode.ts`](wallet/src/connect/decode.ts), [`wallet/src/connect/solana.ts`](wallet/src/connect/solana.ts), [`wallet/src/connect/tron.ts`](wallet/src/connect/tron.ts), [`wallet/src/connect/other/`](wallet/src/connect/other/), [`wallet/src/screens/asks.tsx`](wallet/src/screens/asks.tsx) |
| **Who can read what I exchange with a connected app?** | Only you and the app. WalletConnect encrypts the messages end to end; Reown's relay passes them on. The WalletConnect library is loaded only when you open *Connected apps*, follow a link from an app or already have an app connected. The keys of these connections are stored encrypted with your wallet's own key. | [`wallet/src/connect/connector.ts`](wallet/src/connect/connector.ts), [`wallet/src/connect/store.ts`](wallet/src/connect/store.ts) |
| **What happens when a network shuts down?** | The wallet knows the networks whose teams are closing them and the last day each team has named. When you hold coins on one, it warns you on *Home* and on the pages of that coin, and offers to swap the coin to Ethereum or to open the network's own bridge. Closed networks leave the list. Digamber's server also tells the wallet when a network has made no new block for two days (`nets` in `/api/config`). These are only notices: nothing moves until you confirm it. | [`wallet/src/chain/ending.json`](wallet/src/chain/ending.json), [`wallet/src/chain/ending.ts`](wallet/src/chain/ending.ts), [`wallet/src/ui/ending.tsx`](wallet/src/ui/ending.tsx) |
| **Where does the token list come from?** | `wallet/public/tokens/*.json` built from Trust Wallet assets, the Uniswap default token list, the Cosmos chain registry and the public token lists of the newer networks (custom tokens supported by contract address). | [`wallet/src/chain/assets.ts`](wallet/src/chain/assets.ts) |
| **What happens when connecting to Digamber Vault?** | You sign a short ownership message. That signature cannot authorize transfers or move funds. | [`wallet/src/app/link.ts`](wallet/src/app/link.ts) |
| **Who pays the network fee?** | You do, in the network's own coin. There is one exception: when this wallet is connected to a Digamber Vault account, Digamber pays the fee of plain USDT and USDC transfers on BNB Smart Chain through NodeReal MegaFuel. That covers only these two token contracts, a gas limit of up to 100,000 and up to 20 sends a day for each wallet. The wallet asks for a free fee only when the token and the gas fit, Digamber's server checks every such transaction again, and the MegaFuel policy sets daily limits of its own for each wallet. Such a transaction has a gas price of 0 and is still signed solely on your device. The network fee of a swap is always yours. | [`wallet/src/chain/evm.ts`](wallet/src/chain/evm.ts), [`wallet/src/chain/assets.ts`](wallet/src/chain/assets.ts) |
| **What passes between the wallet and the apps?** | Inside the Android and Windows apps the page has one bridge, `window.dvKeys`, open only to pages of `https://wallet.digamber.in`. It carries the fingerprint key (Android), requests to swap and blockchain services, the page of a payment company to open, links from other apps, and the colours of the page's edges for the bars around it. Recovery phrases, passwords and private keys never cross it. | [`wallet/src/app/bridge.ts`](wallet/src/app/bridge.ts), [`windows/wallet.rs`](windows/wallet.rs) |
| **Can the page exfiltrate keys elsewhere?** | Server enforces `Content-Security-Policy`: scripts only from the wallet itself (`script-src 'self'`), no other site may embed it (`frame-ancestors 'none'`), and connections only to the wallet's own origin and three WalletConnect addresses (`connect-src 'self' https://rpc.walletconnect.org https://verify.walletconnect.org wss://relay.walletconnect.org`). The page itself carries this list too, together with the coin servers of `electrum.json`, because Digamber's apps use the same page and reach those servers directly; on the website the header is stricter and decides. Check live headers with `curl -sI https://wallet.digamber.in/`. | Server CSP headers, [`wallet/vite.config.ts`](wallet/vite.config.ts) |

---

## Fingerprint Unlock in the Android App

In Digamber's Android app, the wallet can be unlocked with a fingerprint. The app creates a hardware-backed key inside **Android Keystore** requiring strong biometric authentication, sealing a random 32-byte unlock key. That unlock key is released **only** to pages served from `https://wallet.digamber.in` and **only** after a verified fingerprint check. Recovery phrases and private keys never cross the bridge. See [`android/WalletKeys.kt`](android/WalletKeys.kt).

---

## The Wallet in the Android and Windows Apps

Digamber's apps for Android (from version 1.7.0) and Windows (from version 1.1.0) hold both interfaces, Digamber Vault and Digamber Wallet, and carry this wallet built in. From Android 1.9.0 and Windows 1.3.0 they open again in the interface you used last. The files of a build of this code are inside the app and are served at `https://wallet.digamber.in` from there, so the wallet opens, keeps the same data and can send payments even when the website cannot be reached. The built-in copy changes with each app release, so it can be a version behind the website. Requests to `/api/` still go to Digamber's server first. See [`android/WalletBundle.kt`](android/WalletBundle.kt) and [`windows/webview2.rs`](windows/webview2.rs).

From Android 1.8.0 and Windows 1.2.0, a payment company's page also opens inside the app, on a screen of its own. That screen has no access to the wallet, and its cookies are kept apart from the rest of the app (on phones with an old WebView they share one store, where each site still sees only its own). It shows the name of the site you are on, and the app does one thing on the page: it puts your receiving address into the address field, only on the site it was asked to and only when the field is empty. Banking and UPI apps open as usual. See [`android/PayPage.kt`](android/PayPage.kt), [`android/fill_address.js`](android/fill_address.js) and [`windows/pay.rs`](windows/pay.rs).

---

## Run Locally

```bash
npm ci
npm run dev
```

Opens at `http://127.0.0.1:3100` (with `/api` proxied to `wallet.digamber.in`; override with `WALLET_API_ORIGIN`). Creating, restoring, receiving, and sending work locally; Vault sign-in pairing works on `wallet.digamber.in`.

---

## Technology Stack

<div align="center">
  <img src="./docs/assets/stack-footer.svg" alt="Wallet Cryptography and Frontend Stack" width="100%" />
</div>

---

## License & Security Reports

- **Code License:** [GNU General Public License v3.0 only](./LICENSE) (`GPL-3.0-only`), with an [additional permission](./LICENSE-EXCEPTION) to combine it with the WalletConnect libraries.
- **WalletConnect:** Portions © 2025 Reown, Inc. All Rights Reserved. The `@walletconnect/*` packages are not covered by the GPL; they come from npm under the WalletConnect Community License ([`wallet/public/licenses/walletconnect.txt`](wallet/public/licenses/walletconnect.txt)).
- **Reserved Brand Assets:** The Digamber name, logo, and the intro film on the live site are not covered by the GPL license and may not be used for other products.
- **Third-Party Licenses:** Coin & network icons from web3icons (`MIT`, [`wallet/public/icons/LICENSE-web3icons.txt`](wallet/public/icons/LICENSE-web3icons.txt)), logos of exchanges and bridges from [lifinance/types](https://github.com/lifinance/types) (`Apache-2.0`), Dogecoin's is our own drawing; the list of EVM networks from [ethereum-lists/chains](https://github.com/ethereum-lists/chains) (`MIT`); Cosmos networks from the [chain registry](https://github.com/cosmos/chain-registry) (`Apache-2.0`); token metadata from Trust Wallet assets (`MIT`) & Uniswap default token list (`GPL-3.0-or-later`); Instrument Sans & Geist Mono fonts (`SIL OFL 1.1`, `wallet/public/fonts/`); jsQR (`Apache-2.0`, [`wallet/public/vendor/jsqr/LICENSE-jsqr.txt`](wallet/public/vendor/jsqr/LICENSE-jsqr.txt)). The full texts of all of them are in [`wallet/public/licenses/`](wallet/public/licenses/) and in the wallet under *Settings > Licenses*.
- **Security Reports:** Write to **`support@digamber.in`** (please do not open public issues for vulnerabilities). See [`SECURITY.md`](SECURITY.md).

<div align="center">
  <br />
  <img src="./docs/assets/digamber-logo-512.png" alt="Digamber logo" width="52" />
  <br />
  <sub><strong>Digamber</strong> · <a href="https://www.digamber.in">www.digamber.in</a> · <a href="https://wallet.digamber.in">wallet.digamber.in</a> · <a href="mailto:support@digamber.in">support@digamber.in</a></sub>
</div>

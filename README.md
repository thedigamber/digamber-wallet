<div align="center">

<a href="https://wallet.digamber.in">
  <img src="./docs/assets/hero-banner.svg" alt="Digamber Wallet Open-Source Banner" width="100%" />
</a>

<br />

<a href="https://wallet.digamber.in"><img src="https://img.shields.io/badge/Live_Wallet-wallet.digamber.in-be123c?style=for-the-badge&logoColor=white" alt="Digamber Wallet Live" /></a>
<a href="https://www.digamber.in"><img src="https://img.shields.io/badge/Digamber_Vault-www.digamber.in-c99532?style=for-the-badge&logoColor=white" alt="Digamber Vault Website" /></a>
<a href="./SECURITY.md"><img src="https://img.shields.io/badge/Audit-135_Files_Byte_Matched-12985a?style=for-the-badge&logoColor=white" alt="135 Files Verified" /></a>
<a href="https://t.me/DigamberVault"><img src="https://img.shields.io/badge/Telegram-@DigamberVault-161b26?style=for-the-badge&logo=telegram&logoColor=26A5E4" alt="Telegram" /></a>
<a href="https://www.youtube.com/@digambervault"><img src="https://img.shields.io/badge/YouTube-@digambervault-161b26?style=for-the-badge&logo=youtube&logoColor=FF0000" alt="YouTube" /></a>
<a href="./LICENSE"><img src="https://img.shields.io/badge/License-GPL--3.0--only-0a0e17?style=for-the-badge" alt="GPL-3.0-only" /></a>

</div>

---

This is the source code of the web wallet at **[wallet.digamber.in](https://wallet.digamber.in)**. It holds **Bitcoin**, **Ethereum**, **Solana**, **TRON**, **BNB Chain**, **Litecoin**, **Dogecoin**, and **9,800+ tokens across 43 networks**. The wallet creates your recovery phrase and private keys on your own device, encrypts them there, and keeps them there — they are never sent to Digamber's servers.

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
All 135 files served by https://wallet.digamber.in are byte-for-byte the same as this build.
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
  <img src="./docs/assets/networks.svg" alt="43 Supported Blockchains and Derivation Paths" width="100%" />
</div>

---

## What Is in This Repository

| Path | Purpose |
| :--- | :--- |
| `wallet/` | Complete client-side wallet web app served at [wallet.digamber.in](https://wallet.digamber.in) (React, TypeScript, Vite) |
| `scripts/verify.mjs` | Downloads live files from `wallet.digamber.in` and verifies byte-for-byte match against your local build |
| `android/WalletKeys.kt` | Code in the Digamber Vault Android app protecting the fingerprint unlock key inside Android Keystore |
| `android/WalletBundle.kt` | Code in the Android app that serves the wallet built into the app at `https://wallet.digamber.in` |
| `android/WalletNet.kt` | Code in the Android app that lets the wallet reach blockchain services itself when Digamber's server does not answer |
| `windows/wallet.rs`, `windows/webview2.rs` | The same two parts in the Digamber Vault Windows app |
| `package-lock.json` | Pins the exact version of every npm dependency for deterministic reproducible builds |
| `SECURITY.md` | Security reporting policy and independent audit instructions |

*The Digamber Vault website and backend servers are not part of this repository.*

---

## Where to Audit (File-by-File Map)

| Question | Answer | Source |
| :--- | :--- | :--- |
| **How is the recovery phrase made?** | 12 English words (BIP-39) from 128 bits of entropy via browser `crypto.getRandomValues`. | [`wallet/src/core/phrase.ts`](wallet/src/core/phrase.ts), [`wallet/src/core/bytes.ts`](wallet/src/core/bytes.ts) |
| **Which derivation paths are used?** | Standard paths matching Trust Wallet, MetaMask, and Phantom: EVM `m/44'/60'/0'/0/0`, BTC `m/84'/0'/0'/0/0` (native SegWit), LTC `m/84'/2'/0'/0/0`, DOGE `m/44'/3'/0'/0/0`, TRON `m/44'/195'/0'/0/0`, Solana `m/44'/501'/0'` (plus Phantom `m/44'/501'/0'/0'` auto-scan & switch in Settings). | [`wallet/src/core/keys.ts`](wallet/src/core/keys.ts), [`wallet/src/chain/networks.ts`](wallet/src/chain/networks.ts) |
| **How is the wallet stored?** | Password stretched with `PBKDF2-SHA256` (600,000 rounds) into an `AES-256-GCM` key. Only ciphertext is saved in IndexedDB. | [`wallet/src/core/seal.ts`](wallet/src/core/seal.ts), [`wallet/src/core/idb.ts`](wallet/src/core/idb.ts) |
| **How are transactions signed?** | Strictly in the browser: EVM with `ethers`, BTC/LTC/DOGE with `@scure/btc-signer`, Solana with `ed25519` (`@noble/curves`), TRON with `secp256k1` (`ethers`). Only signed transactions leave the device. | [`wallet/src/chain/evm.ts`](wallet/src/chain/evm.ts), [`wallet/src/chain/utxo.ts`](wallet/src/chain/utxo.ts), [`wallet/src/chain/sol.ts`](wallet/src/chain/sol.ts), [`wallet/src/chain/tron.ts`](wallet/src/chain/tron.ts) |
| **Where does the app send data?** | Only to its own origin (`/api/...`): `/api/rpc/<chainId>`, `/api/sol`, `/api/utxo/...`, `/api/tron/...`, `/api/prices/...`, `/api/logo/...`, `/api/ramp`, and `/api/gasless/56`. The server sees your addresses and your IP address; the services behind it see your addresses but not your IP address. In the Digamber Vault apps for Android and Windows, when Digamber's server does not answer, the wallet sends the same requests straight to the public services behind it (blockchain nodes, block explorers, coins.llama.fi and Binance for prices, Trust Wallet's public logo files, open.er-api.com for currency rates), only to a fixed list of https addresses and without cookies, so those services then also see your IP address. | [`wallet/src/app/api.ts`](wallet/src/app/api.ts), [`wallet/src/chain/rpc.ts`](wallet/src/chain/rpc.ts), [`wallet/src/net/`](wallet/src/net/), [`android/WalletNet.kt`](android/WalletNet.kt), [`windows/wallet.rs`](windows/wallet.rs) |
| **What happens when I tap Buy or Sell?** | Buying and selling are done by separate companies on their own websites: Onramp.money, MoonPay, Ramp Network, Paybis and Alchemy Pay. The wallet asks Digamber's server (`/api/ramp`) which country your connection comes from and which services are open there. If the server does not answer, it uses its own copy of the list (`/ramp/services.json`) and your device's time zone. The server can only leave services out: the links are fixed in this code, so it cannot make the wallet open any other site. Nothing goes to a service until you tap *Continue*, which opens its page in a new tab or, in the apps, in the browser. The link carries the coin and network and, for some services, your country, your currency and, when you buy, your address. Payment and any ID check happen on that company's page under its own terms. | [`wallet/src/ramp/links.ts`](wallet/src/ramp/links.ts), [`wallet/src/ramp/data.ts`](wallet/src/ramp/data.ts), [`wallet/src/screens/ramp.tsx`](wallet/src/screens/ramp.tsx) |
| **Where does the token list come from?** | `wallet/public/tokens/*.json` built from Trust Wallet assets and the Uniswap default token list (custom tokens supported by contract address). | [`wallet/src/chain/assets.ts`](wallet/src/chain/assets.ts) |
| **What happens when connecting to Digamber Vault?** | You sign a short ownership message. That signature cannot authorize transfers or move funds. | [`wallet/src/app/link.ts`](wallet/src/app/link.ts) |
| **Who pays BNB Chain gas when linked?** | Digamber sponsors gas via NodeReal MegaFuel for Vault-linked wallets; every transaction is still signed solely on your device. | [`wallet/src/chain/evm.ts`](wallet/src/chain/evm.ts) |
| **Can the page exfiltrate keys elsewhere?** | Server enforces `Content-Security-Policy` (`connect-src 'self'`, `script-src 'self'`, `frame-ancestors 'none'`), and the same policy is written into the page itself. Check live headers with `curl -sI https://wallet.digamber.in/`. | Server CSP headers, [`wallet/vite.config.ts`](wallet/vite.config.ts) |

---

## Fingerprint Unlock in the Android App

In the Digamber Vault Android app, the wallet can be unlocked with a fingerprint. The app creates a hardware-backed key inside **Android Keystore** requiring strong biometric authentication, sealing a random 32-byte unlock key. That unlock key is released **only** to pages served from `https://wallet.digamber.in` and **only** after a verified fingerprint check. Recovery phrases and private keys never cross the bridge. See [`android/WalletKeys.kt`](android/WalletKeys.kt).

---

## The Wallet in the Android and Windows Apps

The Digamber Vault apps for Android (from version 1.7.0) and Windows (from version 1.1.0) carry this wallet built in. The files of a build of this code are inside the app and are served at `https://wallet.digamber.in` from there, so the wallet opens, keeps the same data and can send payments even when the website cannot be reached. The built-in copy changes with each app release, so it can be a version behind the website. Requests to `/api/` still go to Digamber's server first. See [`android/WalletBundle.kt`](android/WalletBundle.kt) and [`windows/webview2.rs`](windows/webview2.rs).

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

- **Code License:** [GNU General Public License v3.0 only](./LICENSE) (`GPL-3.0-only`).
- **Reserved Brand Assets:** The Digamber name, logo, and the intro film on the live site are not covered by the GPL license and may not be used for other products.
- **Third-Party Licenses:** Coin & network icons from web3icons (`MIT`, [`wallet/public/icons/LICENSE-web3icons.txt`](wallet/public/icons/LICENSE-web3icons.txt)); token metadata from Trust Wallet assets (`MIT`) & Uniswap default token list (`GPL-3.0-or-later`); Instrument Sans & Geist Mono fonts (`SIL OFL 1.1`, `wallet/public/fonts/`); jsQR (`Apache-2.0`, [`wallet/public/vendor/jsqr/LICENSE-jsqr.txt`](wallet/public/vendor/jsqr/LICENSE-jsqr.txt)).
- **Security Reports:** Write to **`support@digamber.in`** (please do not open public issues for vulnerabilities). See [`SECURITY.md`](SECURITY.md).

<div align="center">
  <br />
  <img src="./docs/assets/digamber-logo-512.png" alt="Digamber Vault Brand Mark" width="52" />
  <br />
  <sub><strong>Digamber Vault</strong> · <a href="https://www.digamber.in">www.digamber.in</a> · <a href="https://wallet.digamber.in">wallet.digamber.in</a> · <a href="mailto:support@digamber.in">support@digamber.in</a></sub>
</div>

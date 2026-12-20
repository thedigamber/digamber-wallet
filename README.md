# Digamber Wallet

This is the source code of the web wallet at [wallet.digamber.in](https://wallet.digamber.in). The wallet creates your recovery phrase and private keys on your own device. It encrypts them there and keeps them there. They are never sent to Digamber's servers.

This repository lets anyone, person or AI, check two things:

1. What the code does with your recovery phrase and keys.
2. That the files served at wallet.digamber.in are built from exactly this code.

## What is in this repository

| Path | What it is |
| --- | --- |
| `wallet/` | The complete wallet web app that runs at wallet.digamber.in (React, TypeScript, Vite, ethers). |
| `scripts/verify.mjs` | Compares your own build of this code with the files that wallet.digamber.in serves, byte for byte. |
| `android/WalletKeys.kt` | The code in the Digamber Vault Android app that holds the fingerprint unlock key for the wallet. |
| `package-lock.json` | Pins the exact version of every package, so builds can be reproduced. |

The Digamber Vault website and its servers are not part of this repository.

## Check that the live wallet matches this code

You need Node.js 20 or newer and npm. The build was tested with Node.js 22.

```
npm ci
npm run build
npm run verify
```

`npm run verify` downloads every file of the live wallet and compares it with your build. When everything matches, the last line is:

```
All 31 files served by https://wallet.digamber.in are byte-for-byte the same as this build.
```

If a file is different, missing, or the live page loads something this build does not have, the script lists it and exits with an error. To check another server, pass its address: `node scripts/verify.mjs https://example.com`.

The build is reproducible. `package-lock.json` fixes every package version, and Vite names each output file after a hash of its content. The same code always gives the same files. `.gitattributes` keeps line endings the same on Windows, macOS and Linux.

## Where to look

| Question | Answer | Code |
| --- | --- | --- |
| How is the recovery phrase made? | 12 English words (BIP-39) from 128 bits of randomness from the browser's `crypto.getRandomValues`. | `wallet/src/core/phrase.ts`, `wallet/src/core/bytes.ts` |
| Which address is used? | The standard path `m/44'/60'/0'/0/0`, so the same phrase opens the same address in other wallets. | `wallet/src/core/phrase.ts` |
| How is it stored? | Your password is stretched with PBKDF2-SHA256 (600,000 rounds) into an AES-256-GCM key. Only the encrypted wallet is saved, in this browser's IndexedDB. | `wallet/src/core/seal.ts`, `wallet/src/core/idb.ts` |
| How are payments signed? | In the browser. Only the signed transaction leaves the device. | `wallet/src/chain/send.ts` |
| Where does the app send data? | Only to its own address (`/api/...`). Blockchain calls go to `/api/rpc/<chainId>`, which passes a fixed list of read and send methods on to blockchain nodes. Sponsored BNB Chain payments go to `/api/gasless/56`. | `wallet/src/app/api.ts`, `wallet/src/chain/rpc.ts` |
| What happens when I connect the wallet to Digamber Vault? | You sign a short text message that proves you own the address. The signature cannot move your coins. | `wallet/src/app/link.ts` |
| Who pays the network fee on BNB Chain? | For wallets connected to a Vault, Digamber pays it through a gas sponsor (NodeReal MegaFuel). You still sign every payment yourself. | `wallet/src/chain/send.ts` |
| Can the page send my data somewhere else? | The server sends a strict Content-Security-Policy (`connect-src 'self'`, `script-src 'self'`, `frame-ancestors 'none'`). The browser blocks requests to any other site. You can check the headers with `curl -sI https://wallet.digamber.in/`. | Server headers |

You can also open the browser's developer tools while you use the wallet and watch the Network tab.

## Fingerprint unlock in the Android app

In the Digamber Vault Android app, the wallet can be unlocked with a fingerprint. The app makes a key in Android Keystore that only works after a strong biometric check. That key seals a random 32-byte unlock key. The app gives the unlock key back only to pages from `https://wallet.digamber.in`, and only after a successful fingerprint check. Only this unlock key crosses between the page and the app. The recovery phrase and private keys never do. See `android/WalletKeys.kt`.

## Run the wallet on your computer

```
npm ci
npm run dev
```

This opens the wallet at http://127.0.0.1:3100. Its `/api` calls go to wallet.digamber.in. To use another server, set `WALLET_API_ORIGIN` first. On your computer you can create, restore, receive and send. Features that need a Digamber Vault sign-in work only on wallet.digamber.in.

## License

The code is licensed under the GNU General Public License v3.0 only. See `LICENSE`.

The Digamber name and logo are not covered by this license. They may not be used for other products.

Third-party files:

- Coin and network icons from web3icons, MIT License (`wallet/public/icons/LICENSE-web3icons.txt`)
- jsQR, Apache License 2.0 (`wallet/public/vendor/jsqr/LICENSE-jsqr.txt`)

## Security reports

Found a security problem? Write to support@digamber.in. Please do not open a public issue for it.

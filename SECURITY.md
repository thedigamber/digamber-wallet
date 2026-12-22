# Security Policy

## Reporting a Vulnerability

Found a security issue in Digamber Wallet or `wallet.digamber.in`?

Please write directly to **`support@digamber.in`** with reproduction details, and **do not open a public issue** for security vulnerabilities.

## Independent Build Verification

Anyone can independently verify that the JavaScript, CSS, and HTML served at [wallet.digamber.in](https://wallet.digamber.in) match this exact source tree byte-for-byte:

```bash
git clone https://github.com/thedigamber/digamber-wallet.git
cd digamber-wallet
npm ci --ignore-scripts --no-audit --no-fund
npm run build
npm run verify
```

Expected final output:

```text
All 135 files served by https://wallet.digamber.in are byte-for-byte the same as this build.
```

You can also inspect the live Content-Security-Policy directly:

```bash
curl -sI https://wallet.digamber.in/ | grep -i '^content-security-policy'
```

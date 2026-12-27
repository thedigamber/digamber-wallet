//! Digamber Wallet built into the app: its files (the folder "wallet", see build.rs) are served at https://wallet.digamber.in
//! from inside the app, so the wallet opens and works without the website. Only /api/ and the /media/ files that are not
//! in the app go to the network.
//!
//! The wallet talks to the app through window.dvKeys (the same bridge as in the Android app). It asks blockchain and swap
//! services directly through the app ({"op":"http"}): swap prices always, everything else when Digamber's server cannot be
//! reached. Only https addresses of the fixed list in wallet_hosts.rs are allowed, without cookies and without following
//! redirects.
//!
//! A network that the user added has its own RPC address. For those the wallet sends "open":true, and the app then allows any
//! public https host, but only for JSON-RPC calls to a blockchain node. "b64":true marks a body that is binary (some networks
//! take signed transactions as bytes).

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use crate::config;
use crate::wallet_hosts::HOSTS;
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::net::{IpAddr, ToSocketAddrs};
use std::sync::OnceLock;
use std::time::Duration;
use url::Url;

mod files {
    include!(concat!(env!("OUT_DIR"), "/wallet_files.rs"));
}

pub const HOST: &str = "wallet.digamber.in";
pub const HOME_URL: &str = "https://wallet.digamber.in/";
const INDEX: &str = "index.html";
const CSP: &str = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' https://rpc.walletconnect.org https://verify.walletconnect.org wss://relay.walletconnect.org wss://electrum1.cipig.net:30060 wss://electrum2.cipig.net:30060 wss://electrum.imaginary.cash:50004 wss://bch.imaginary.cash:50004 wss://blackie.c3-soft.com:50004 wss://cashnode.bch.ninja:50004 wss://bch.soul-dev.com:50004 wss://bch.loping.net:50004 wss://electrum1.cipig.net:30061 wss://electrum2.cipig.net:30061 wss://electrum1.cipig.net:30058 wss://electrum2.cipig.net:30058; manifest-src 'self'; media-src 'self' blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'; upgrade-insecure-requests";
const PERMISSIONS: &str = "camera=(self), microphone=(), geolocation=(), payment=(), usb=()";

const MAX_MESSAGE: usize = 1_000_000;
const MAX_URL: usize = 6_000;
const MAX_LINK: usize = 4_096;
const MAX_BODY: usize = 600_000;
const MAX_TEXT: usize = 8 * 1024 * 1024;
const MAX_BINARY: usize = 256 * 1024;
const SUFFIXES: &[&str] = &[".publicnode.com", ".drpc.org"];
const LOGO_HOST: &str = "raw.githubusercontent.com";
const OPEN_PORTS: &[u16] = &[443, 2053, 2083, 2087, 2096, 8443, 8545, 8546, 9545, 9650];
const LOCAL_NAMES: &[&str] = &["localhost", "local", "internal", "intranet", "lan", "home", "arpa", "test", "invalid", "example", "onion"];

/// One answer for a request to https://wallet.digamber.in.
#[derive(Debug)]
pub struct Page {
    pub status: u16,
    pub reason: &'static str,
    pub headers: Vec<(&'static str, String)>,
    pub body: &'static [u8],
}

impl Page {
    /// The headers as WebView2 wants them: one "Name: value" per line.
    pub fn header_text(&self) -> String {
        self.headers.iter().map(|(k, v)| format!("{k}: {v}\n")).collect()
    }
}

pub fn is_wallet_origin(url: &Url) -> bool {
    url.scheme() == "https"
        && url.host_str().map(|h| h.eq_ignore_ascii_case(HOST)).unwrap_or(false)
        && matches!(url.port(), None | Some(443))
}

fn file(name: &str) -> Option<&'static [u8]> {
    files::FILES.iter().find(|(path, _)| *path == name).map(|(_, bytes)| *bytes)
}

fn decode(path: &str) -> Option<String> {
    let bytes = path.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = path.get(i + 1..i + 3)?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn mime(name: &str) -> &'static str {
    match name.rsplit_once('.').map(|(_, ext)| ext.to_ascii_lowercase()).as_deref() {
        Some("html") => "text/html; charset=utf-8",
        Some("js") | Some("mjs") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("json") => "application/json; charset=utf-8",
        Some("webmanifest") => "application/manifest+json; charset=utf-8",
        Some("txt") => "text/plain; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("ico") => "image/x-icon",
        Some("woff2") => "font/woff2",
        Some("woff") => "font/woff",
        Some("ttf") => "font/ttf",
        Some("wasm") => "application/wasm",
        _ => "application/octet-stream",
    }
}

fn not_found() -> Page {
    Page {
        status: 404,
        reason: "Not Found",
        headers: vec![("Content-Type", "text/plain; charset=utf-8".into()), ("Cache-Control", "no-store".into()), ("X-Content-Type-Options", "nosniff".into())],
        body: b"Not found",
    }
}

/// The answer for a request to the wallet, or None when it goes to the network (another site, /api/, /media/ files that
/// are not in the app).
pub fn page(url: &Url, method: &str) -> Option<Page> {
    if !is_wallet_origin(url) {
        return None;
    }
    let path = match decode(url.path()) {
        Some(p) if !p.contains("..") && !p.contains('\\') && !p.contains('\0') => p,
        _ => return Some(not_found()),
    };
    let name = if path == "/" || path.is_empty() { INDEX } else { path.trim_start_matches('/') };
    let known = file(name);
    if known.is_none() && (path.starts_with("/api/") || path.starts_with("/media/")) {
        return None;
    }
    let method = method.to_ascii_uppercase();
    if method != "GET" && method != "HEAD" {
        return if known.is_some() { Some(not_found()) } else { None };
    }
    let (name, body) = match known {
        Some(body) => (name, body),
        None if !name.rsplit('/').next().unwrap_or("").contains('.') => (INDEX, file(INDEX)?),
        None => return Some(not_found()),
    };
    let mut headers = vec![
        ("Content-Type", mime(name).to_owned()),
        ("Cache-Control", if name == INDEX { "no-store".to_owned() } else { "no-cache".to_owned() }),
        ("X-Content-Type-Options", "nosniff".to_owned()),
        ("Referrer-Policy", "no-referrer".to_owned()),
    ];
    if name.ends_with(".html") {
        headers.push(("Content-Security-Policy", CSP.to_owned()));
        headers.push(("Permissions-Policy", PERMISSIONS.to_owned()));
        headers.push(("X-Frame-Options", "DENY".to_owned()));
        headers.push(("Cross-Origin-Opener-Policy", "same-origin".to_owned()));
    }
    Some(Page { status: 200, reason: "OK", headers, body: if method == "HEAD" { &[] } else { body } })
}

/* --------------------------------------------------------------------------------------------------------- the bridge */

#[derive(Deserialize)]
struct Message {
    #[serde(default)]
    id: String,
    #[serde(default)]
    op: String,
    url: Option<String>,
    method: Option<String>,
    headers: Option<Map<String, Value>>,
    body: Option<String>,
    timeout: Option<u64>,
    #[serde(default)]
    binary: bool,
    #[serde(default)]
    b64: bool,
    #[serde(default)]
    open: bool,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Outgoing {
    pub url: Url,
    pub post: bool,
    pub headers: Vec<(&'static str, String)>,
    pub body: Option<Vec<u8>>,
    pub timeout: Duration,
    pub binary: bool,
    pub open: bool,
}

pub fn allowed(url: &Url) -> bool {
    if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    let Some(host) = url.host_str().map(str::to_ascii_lowercase) else { return false };
    if let Some(port) = url.port().filter(|p| *p != 443) {
        return HOSTS.contains(&format!("{host}:{port}").as_str());
    }
    if host == LOGO_HOST {
        return logo_path(url.path());
    }
    HOSTS.contains(&host.as_str()) || SUFFIXES.iter().any(|s| host.ends_with(s) && host.len() > s.len())
}

/// The RPC address of a network that the user added: a public name, never this computer or its own network.
pub fn open_allowed(url: &Url) -> bool {
    if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    if !OPEN_PORTS.contains(&url.port().unwrap_or(443)) {
        return false;
    }
    let Some(url::Host::Domain(host)) = url.host() else { return false };
    let host = host.to_ascii_lowercase();
    if !host.contains('.') || host.len() > 200 || !host.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-') {
        return false;
    }
    if host == "digamber.in" || host.ends_with(".digamber.in") {
        return false;
    }
    !LOCAL_NAMES.contains(&host.rsplit('.').next().unwrap_or(""))
}

/// One JSON-RPC call or a list of them, each for an EVM node.
fn node_call(text: &str) -> bool {
    let named = |v: &Value| {
        v["method"].as_str().and_then(|m| m.split_once('_')).is_some_and(|(space, name)| {
            matches!(space, "eth" | "net" | "web3") && (1..=48).contains(&name.len()) && name.bytes().all(|b| b.is_ascii_alphanumeric())
        })
    };
    match serde_json::from_str::<Value>(text) {
        Ok(Value::Array(list)) => (1..=100).contains(&list.len()) && list.iter().all(named),
        Ok(one) => named(&one),
        Err(_) => false,
    }
}

fn is_public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(a) => {
            let [x, y, z, _] = a.octets();
            !(a.is_loopback() || a.is_private() || a.is_link_local() || a.is_multicast() || a.is_unspecified())
                && x != 0
                && x < 240
                && !(x == 100 && (64..=127).contains(&y))
                && !(x == 198 && (18..=19).contains(&y))
                && !(x == 192 && y == 0 && z == 0)
        }
        IpAddr::V6(a) => match a.to_ipv4_mapped() {
            Some(v4) => is_public(IpAddr::V4(v4)),
            None => {
                let first = a.segments()[0];
                !(a.is_loopback() || a.is_unspecified() || a.is_multicast()) && (first & 0xfe00) != 0xfc00 && (first & 0xffc0) != 0xfe80
            }
        },
    }
}

async fn leads_outside(url: &Url) -> bool {
    let Some(host) = url.host_str().map(str::to_owned) else { return false };
    let port = url.port().unwrap_or(443);
    tokio::task::spawn_blocking(move || {
        let Ok(found) = (host.as_str(), port).to_socket_addrs() else { return false };
        let all: Vec<IpAddr> = found.map(|a| a.ip()).collect();
        !all.is_empty() && all.into_iter().all(is_public)
    })
    .await
    .unwrap_or(false)
}

fn logo_path(path: &str) -> bool {
    let Some(rest) = path.strip_prefix("/trustwallet/assets/master/blockchains/") else { return false };
    let parts: Vec<&str> = rest.split('/').collect();
    parts.len() == 4
        && (2..=20).contains(&parts[0].len())
        && parts[0].bytes().all(|b| b.is_ascii_lowercase())
        && parts[1] == "assets"
        && (20..=64).contains(&parts[2].len())
        && parts[2].bytes().all(|b| b.is_ascii_alphanumeric())
        && parts[3] == "logo.png"
}

fn outgoing(m: &Message) -> Option<Outgoing> {
    let text = m.url.as_deref()?;
    if text.len() > MAX_URL {
        return None;
    }
    let url = Url::parse(text).ok()?;
    let listed = allowed(&url);
    if !listed && !(m.open && open_allowed(&url)) {
        return None;
    }
    let post = match m.method.as_deref().unwrap_or("GET").to_ascii_uppercase().as_str() {
        "GET" => false,
        "POST" => true,
        _ => return None,
    };
    let mut headers = Vec::new();
    if let Some(h) = &m.headers {
        for (key, value) in h {
            let name = ["Accept", "Content-Type"].into_iter().find(|n| n.eq_ignore_ascii_case(key));
            if let (Some(name), Some(value)) = (name, value.as_str()) {
                if value.len() <= 200 && !value.contains(['\r', '\n']) {
                    headers.push((name, value.to_owned()));
                }
            }
        }
    }
    if m.body.is_some() && (!post || m.body.as_ref().map(String::len).unwrap_or(0) > MAX_BODY) {
        return None;
    }
    if !listed && (m.b64 || !m.body.as_deref().is_some_and(node_call)) {
        return None;
    }
    let body = match &m.body {
        Some(text) if m.b64 => Some(STANDARD.decode(text).ok()?),
        Some(text) => Some(text.clone().into_bytes()),
        None => None,
    };
    let timeout = Duration::from_millis(m.timeout.unwrap_or(12_000).clamp(1_000, 26_000));
    Some(Outgoing { url, post, headers, body, timeout, binary: m.binary, open: !listed })
}

fn client() -> Option<&'static reqwest::Client> {
    static CLIENT: OnceLock<Option<reqwest::Client>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .user_agent("DigamberWallet/1.0")
                .connect_timeout(Duration::from_secs(10))
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .ok()
        })
        .as_ref()
}

async fn send(o: Outgoing) -> Option<(u16, String)> {
    let client = client()?;
    if o.open && !leads_outside(&o.url).await {
        return None;
    }
    let mut req = if o.post { client.post(o.url) } else { client.get(o.url) };
    for (k, v) in &o.headers {
        req = req.header(*k, v.as_str());
    }
    if let Some(body) = o.body {
        req = req.body(body);
    }
    let mut res = req.timeout(o.timeout).send().await.ok()?;
    let status = res.status().as_u16();
    let limit = if o.binary { MAX_BINARY } else { MAX_TEXT };
    let mut bytes = Vec::new();
    while let Some(chunk) = res.chunk().await.ok()? {
        if bytes.len() + chunk.len() > limit {
            return None;
        }
        bytes.extend_from_slice(&chunk);
    }
    let body = if o.binary { STANDARD.encode(&bytes) } else { String::from_utf8_lossy(&bytes).into_owned() };
    Some((status, body))
}

/// What this app can do for the wallet: reach the blockchain services, open payment pages, step aside for another app, and
/// colour the title bar like the page.
fn caps() -> Value {
    json!({ "net": true, "pay": true, "leave": true, "edges": true })
}

/// The id and the name of a message that the app itself answers, not this module.
pub fn request(message: &str) -> Option<(String, String)> {
    if message.len() > MAX_MESSAGE {
        return None;
    }
    let m: Message = serde_json::from_str(message).ok()?;
    let id: String = m.id.chars().take(64).collect();
    (!id.is_empty()).then_some((id, m.op))
}

/// True when the page says that it takes links from other apps while it is open.
pub fn takes_links(message: &str) -> bool {
    serde_json::from_str::<Value>(message).map(|v| v["op"] == "caps" && v["links"] == true).unwrap_or(false)
}

/// digamberwallet://wc?uri=... from another app (WalletConnect): the page of the wallet that connects to it.
pub fn link_page(url: &Url) -> Option<Url> {
    if url.scheme() != config::WALLET_SCHEME || url.as_str().len() > MAX_LINK {
        return None;
    }
    let text = url.as_str();
    let rest = text.split_once(':').map(|(_, r)| r).unwrap_or("").trim_start_matches('/');
    let (place, query) = rest.split_once('?').unwrap_or((rest, ""));
    let query = query.split('#').next().unwrap_or("");
    if !place.trim_end_matches('/').eq_ignore_ascii_case("wc") {
        return Url::parse(HOME_URL).ok();
    }
    Url::parse(&if query.is_empty() { format!("{HOME_URL}wc") } else { format!("{HOME_URL}wc?{query}") }).ok()
}

pub fn reply(id: &str, ok: bool, data: Option<Value>) -> String {
    let mut v = json!({ "id": id, "ok": ok });
    if let Some(d) = data {
        v["data"] = d;
    }
    v.to_string()
}

/// A message from the wallet page (window.dvKeys.postMessage) and the answer it gets, or None for nonsense.
pub async fn bridge(message: &str) -> Option<String> {
    if message.len() > MAX_MESSAGE {
        return None;
    }
    let m: Message = serde_json::from_str(message).ok()?;
    let id: String = m.id.chars().take(64).collect();
    if id.is_empty() {
        return None;
    }
    Some(match m.op.as_str() {
        "caps" => reply(&id, true, Some(caps())),
        "status" => reply(&id, true, Some(json!({ "available": false, "saved": false }))),
        "http" => match outgoing(&m) {
            Some(o) => match send(o).await {
                Some((status, body)) => reply(&id, true, Some(json!({ "status": status, "body": body }))),
                None => reply(&id, false, None),
            },
            None => reply(&id, false, None),
        },
        _ => reply(&id, false, None),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn u(s: &str) -> Url {
        Url::parse(s).unwrap()
    }

    #[test]
    fn serves_the_built_in_wallet() {
        assert!(file(INDEX).is_some(), "wallet/index.html must be built into the app");
        let p = page(&u("https://wallet.digamber.in/"), "GET").unwrap();
        assert_eq!(p.status, 200);
        assert!(p.header_text().contains("Content-Security-Policy: default-src 'none'"));
        assert!(std::str::from_utf8(p.body).unwrap().contains("<div id=\"root\">"));
        let spa = page(&u("https://wallet.digamber.in/send?x=1"), "GET").unwrap();
        assert_eq!(spa.body, p.body, "app routes get the page");
        let missing = page(&u("https://wallet.digamber.in/assets/nothing-here.js"), "GET").unwrap();
        assert_eq!(missing.status, 404);
        assert_eq!(page(&u("https://wallet.digamber.in/assets/..%2f..%2fsecret"), "GET").unwrap().status, 404);
        assert_eq!(page(&u("https://wallet.digamber.in/%2e%2e/secret"), "GET").unwrap().body, p.body, "the address is cleaned up first");
        let logo = page(&u("https://wallet.digamber.in/favicon.svg"), "GET").unwrap();
        assert!(logo.header_text().contains("Content-Type: image/svg+xml"));
        assert!(page(&u("https://wallet.digamber.in/api/config"), "GET").is_none(), "the server answers /api/");
        assert!(page(&u("https://wallet.digamber.in/api/rpc/56"), "POST").is_none());
        assert!(page(&u("https://wallet.digamber.in/media/primes.mp4"), "GET").is_none());
        assert!(page(&u("https://www.digamber.in/"), "GET").is_none());
        assert!(page(&u("http://wallet.digamber.in/"), "GET").is_none());
        assert_eq!(page(&u("https://wallet.digamber.in/"), "HEAD").unwrap().body.len(), 0);
    }

    #[test]
    fn only_the_listed_services() {
        assert!(allowed(&u("https://bsc-dataseed.bnbchain.org/")));
        assert!(allowed(&u("https://ethereum-rpc.publicnode.com")));
        assert!(allowed(&u("https://mempool.space/api/address/x")));
        assert!(allowed(&u("https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48/logo.png")));
        assert!(!allowed(&u("https://raw.githubusercontent.com/someone/else/main/file.js")));
        assert!(!allowed(&u("http://mempool.space/api")));
        assert!(!allowed(&u("https://mempool.space:8443/api")));
        assert!(!allowed(&u("https://evil.example/")));
        assert!(!allowed(&u("https://publicnode.com/")));
        assert!(!allowed(&u("https://mempool.space.evil.example/")));
        assert!(!allowed(&u("https://user@mempool.space/")));
        assert!(!allowed(&u("https://www.digamber.in/api/users/me")));
        assert!(allowed(&u("https://li.quest/v1/quote?fromChain=56")));
        assert!(allowed(&u("https://toncenter.com/api/v3/walletStates?address=x")));
        assert!(allowed(&u("https://s1.ripple.com:51234/")));
        assert!(!allowed(&u("https://s1.ripple.com/")));
        assert!(!allowed(&u("https://s1.ripple.com:8443/")));
    }

    #[test]
    fn every_service_of_the_wallet_is_listed() {
        let mut sorted = HOSTS.to_vec();
        sorted.sort_unstable();
        sorted.dedup();
        assert_eq!(sorted.len(), HOSTS.len(), "no host twice");
        assert!(HOSTS.len() > 250);
        assert!(HOSTS.iter().all(|h| h.contains('.') && !h.contains('/') && *h == h.to_ascii_lowercase()));
    }

    #[test]
    fn networks_the_user_added() {
        for good in ["https://rpc.quai.network/cyprus1", "https://node.example.org:8545/x?key=1", "https://rpc.example.com"] {
            assert!(open_allowed(&u(good)), "{good}");
        }
        for bad in [
            "http://rpc.quai.network/", "https://127.0.0.1/", "https://[::1]/", "https://2130706433/", "https://localhost/", "https://router.lan/", "https://nas.local/",
            "https://wallet.digamber.in/api/x", "https://digamber.in/", "https://a:b@rpc.quai.network/", "https://rpc.quai.network:22/", "https://intranet/",
        ] {
            assert!(!open_allowed(&u(bad)), "{bad}");
        }
        assert!(node_call(r#"{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}"#));
        assert!(node_call(r#"[{"method":"eth_getBalance"},{"method":"net_version"}]"#));
        for bad in [r#"{"method":"admin_peers"}"#, r#"{"method":"eth_"}"#, r#"{"a":1}"#, "[]", "x", r#"[{"method":"eth_call"},{"method":"rm"}]"#] {
            assert!(!node_call(bad), "{bad}");
        }
        let ask = |json: &str| outgoing(&serde_json::from_str::<Message>(json).unwrap());
        let call = r#""method":"POST","body":"{\"method\":\"eth_chainId\"}""#;
        assert!(ask(&format!(r#"{{"id":"x","op":"http","url":"https://rpc.quai.network/cyprus1","open":true,{call}}}"#)).unwrap().open);
        assert!(ask(&format!(r#"{{"id":"x","op":"http","url":"https://rpc.quai.network/cyprus1",{call}}}"#)).is_none(), "only when the wallet says so");
        assert!(ask(r#"{"id":"x","op":"http","url":"https://rpc.quai.network/cyprus1","open":true}"#).is_none(), "never a plain page");
        assert!(ask(r#"{"id":"x","op":"http","url":"https://rpc.quai.network/","open":true,"method":"POST","body":"hello"}"#).is_none());
        assert!(!ask(&format!(r#"{{"id":"x","op":"http","url":"https://bsc-rpc.publicnode.com","open":true,{call}}}"#)).unwrap().open);
        for ip in ["127.0.0.1", "10.1.1.1", "192.168.1.1", "172.16.0.1", "169.254.1.1", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "fe80::1", "fd00::1", "::ffff:127.0.0.1"] {
            assert!(!is_public(ip.parse().unwrap()), "{ip}");
        }
        for ip in ["1.1.1.1", "104.18.1.1", "2606:4700::1111", "64:ff9b::101:101"] {
            assert!(is_public(ip.parse().unwrap()), "{ip}");
        }
    }

    #[test]
    fn binary_bodies() {
        let ask = |json: &str| outgoing(&serde_json::from_str::<Message>(json).unwrap());
        let o = ask(r#"{"id":"x","op":"http","url":"https://api.koios.rest/api/v1/submittx","method":"POST","headers":{"Content-Type":"application/cbor"},"body":"hKQA/w==","b64":true}"#).unwrap();
        assert_eq!(o.body.as_deref(), Some(&[0x84u8, 0xa4, 0x00, 0xff][..]));
        assert_eq!(o.headers, vec![("Content-Type", "application/cbor".to_owned())]);
        assert!(ask(r#"{"id":"x","op":"http","url":"https://api.koios.rest/api/v1/submittx","method":"POST","body":"not base64!","b64":true}"#).is_none());
    }

    #[test]
    fn bridge_messages() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let caps: Value = serde_json::from_str(&rt.block_on(bridge(r#"{"id":"a1","op":"caps"}"#)).unwrap()).unwrap();
        assert_eq!(caps, json!({ "id": "a1", "ok": true, "data": { "net": true, "pay": true, "leave": true, "edges": true } }));
        assert_eq!(request(r#"{"id":"a9","op":"pay","url":"https://x.example"}"#), Some(("a9".into(), "pay".into())));
        assert_eq!(request(r#"{"op":"pay"}"#), None);
        assert!(takes_links(r#"{"id":"a1","op":"caps","links":true}"#));
        assert!(!takes_links(r#"{"id":"a1","op":"caps"}"#));
        assert!(!takes_links(r#"{"id":"a1","op":"http","links":true}"#));
        let fp: Value = serde_json::from_str(&rt.block_on(bridge(r#"{"id":"a2","op":"status"}"#)).unwrap()).unwrap();
        assert_eq!(fp["data"]["available"], json!(false));
        let bad: Value = serde_json::from_str(&rt.block_on(bridge(r#"{"id":"a3","op":"http","url":"https://evil.example/"}"#)).unwrap()).unwrap();
        assert_eq!(bad["ok"], json!(false));
        let other: Value = serde_json::from_str(&rt.block_on(bridge(r#"{"id":"a4","op":"load"}"#)).unwrap()).unwrap();
        assert_eq!(other["ok"], json!(false));
        assert!(rt.block_on(bridge(r#"{"op":"caps"}"#)).is_none());
        assert!(rt.block_on(bridge("nonsense")).is_none());
    }

    #[test]
    fn links_from_other_apps() {
        let page = |s: &str| link_page(&u(s)).map(|x| x.to_string());
        assert_eq!(page("digamberwallet://wc?uri=wc%3Aabc%402%3FsymKey%3D1").as_deref(), Some("https://wallet.digamber.in/wc?uri=wc%3Aabc%402%3FsymKey%3D1"));
        assert_eq!(page("digamberwallet://wc?uri=wc:abc@2?relay-protocol=irn&symKey=1").as_deref(), Some("https://wallet.digamber.in/wc?uri=wc:abc@2?relay-protocol=irn&symKey=1"));
        assert_eq!(page("digamberwallet:wc?requestId=1&sessionTopic=2").as_deref(), Some("https://wallet.digamber.in/wc?requestId=1&sessionTopic=2"));
        assert_eq!(page("digamberwallet://wc").as_deref(), Some("https://wallet.digamber.in/wc"));
        assert_eq!(page("digamberwallet://anything/else").as_deref(), Some("https://wallet.digamber.in/"));
        assert_eq!(page("in.digamber.vault://auth?code=x"), None);
        assert_eq!(page("https://wallet.digamber.in/wc?uri=x"), None);
        assert_eq!(page(&format!("digamberwallet://wc?uri={}", "a".repeat(5000))), None);
    }

    #[test]
    fn outgoing_requests() {
        let m: Message = serde_json::from_str(r#"{"id":"x","op":"http","url":"https://coins.llama.fi/prices/current/coingecko:bitcoin","method":"get","headers":{"accept":"application/json","Cookie":"a=b","X-Evil":"1"},"timeout":999999}"#).unwrap();
        let o = outgoing(&m).unwrap();
        assert!(!o.post);
        assert_eq!(o.headers, vec![("Accept", "application/json".to_owned())]);
        assert_eq!(o.timeout, Duration::from_secs(26));
        let get_with_body: Message = serde_json::from_str(r#"{"id":"x","op":"http","url":"https://coins.llama.fi/x","method":"GET","body":"{}"}"#).unwrap();
        assert!(outgoing(&get_with_body).is_none());
        let put: Message = serde_json::from_str(r#"{"id":"x","op":"http","url":"https://coins.llama.fi/x","method":"PUT"}"#).unwrap();
        assert!(outgoing(&put).is_none());
        let post: Message = serde_json::from_str(r#"{"id":"x","op":"http","url":"https://bsc-rpc.publicnode.com","method":"POST","headers":{"Content-Type":"application/json"},"body":"{\"jsonrpc\":\"2.0\"}","binary":false}"#).unwrap();
        let o = outgoing(&post).unwrap();
        assert!(o.post && o.body.is_some());
    }
}

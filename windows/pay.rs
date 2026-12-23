//! The page of a payment company, in a window of its own beside the wallet, while the user buys or sells. The window has its
//! own cookies and none of the app's bridges. Digamber Wallet opens it with {"op":"pay"} (window.dvKeys) and gets the answer
//! when it closes: {"back":"https://wallet.digamber.in/bought?..."} after an order, {} when the user closed it.

use crate::{config, links, wallet};
use serde::Deserialize;
use serde_json::json;
use url::Url;

pub const LABEL: &str = "pay";
/// Puts the wallet's own address into the company's address field, so nobody has to type or paste it.
const FILL_SCRIPT: &str = include_str!("fill_address.js");

const MAX_URL: usize = 6_000;
const MAX_NAME: usize = 40;

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Fill {
    hosts: Vec<String>,
    at: String,
    css: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Order {
    pub url: Url,
    name: String,
    address: String,
    done: Url,
    fill: Option<Fill>,
}

#[derive(Deserialize)]
struct Message {
    url: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    address: String,
    done: String,
    #[serde(default)]
    fill: Option<Fill>,
}

/// What the payment window does with an address it is about to open.
#[derive(Debug, PartialEq, Eq)]
pub enum Step {
    Load,
    Upgrade(Url),
    /// Back to the wallet: with the address the company returned to after an order, or None for any other page of ours.
    Back(Option<String>),
    /// Email and phone links.
    Outside,
    Ignore,
}

fn is_web_page(url: &Url) -> bool {
    url.scheme() == "https" && url.host_str().is_some() && url.username().is_empty() && url.password().is_none() && matches!(url.port(), None | Some(443))
}

fn is_ours(url: &Url) -> bool {
    url.host_str().map(|h| config::INSIDE_HOSTS.iter().any(|own| own.eq_ignore_ascii_case(h))).unwrap_or(false)
}

fn good_host(host: &str) -> bool {
    host.contains('.') && host.len() <= 100 && host.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'.')
}

fn good_fill(f: &Fill) -> bool {
    !f.hosts.is_empty() && f.hosts.len() <= 6 && f.hosts.iter().all(|h| good_host(h)) && (1..=80).contains(&f.at.len()) && (1..=160).contains(&f.css.len())
}

/// Reads {"op":"pay"}; None when anything in it is not what the wallet sends.
pub fn parse(message: &str) -> Option<Order> {
    let m: Message = serde_json::from_str(message).ok()?;
    if m.url.len() > MAX_URL {
        return None;
    }
    let url = Url::parse(&m.url).ok()?;
    if !is_web_page(&url) || is_ours(&url) {
        return None;
    }
    let done = Url::parse(&m.done).ok()?;
    if !wallet::is_wallet_origin(&done) || done.path().trim_end_matches('/').is_empty() {
        return None;
    }
    if m.address.len() > 128 || !m.address.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b':' | b'_' | b'-')) {
        return None;
    }
    let fill = match m.fill {
        Some(f) if good_fill(&f) => Some(f),
        Some(_) => return None,
        None => None,
    };
    let name: String = m.name.trim().chars().filter(|c| !c.is_control()).take(MAX_NAME).collect();
    Some(Order { url, name, address: m.address, done, fill })
}

pub fn step(order: &Order, url: &Url) -> Step {
    match url.scheme() {
        "https" => {
            if is_ours(url) {
                let placed = wallet::is_wallet_origin(url) && url.path().trim_end_matches('/') == order.done.path().trim_end_matches('/');
                Step::Back(placed.then(|| url.to_string()))
            } else {
                Step::Load
            }
        }
        "http" => {
            if is_ours(url) {
                return Step::Back(None);
            }
            let mut https = url.clone();
            if matches!(links::classify(url), links::Nav::Local) || https.set_scheme("https").is_err() {
                Step::Ignore
            } else {
                Step::Upgrade(https)
            }
        }
        "about" | "blob" => Step::Load,
        "mailto" | "tel" => Step::Outside,
        _ => Step::Ignore,
    }
}

/// Bank checks open a small window of their own; anything that is not a web page does not.
pub fn may_open(url: &Url) -> bool {
    (is_web_page(url) && !is_ours(url)) || url.as_str() == "about:blank"
}

/// The company and the site the window shows right now, so the user always sees where they are.
pub fn title(order: &Order, url: &Url) -> String {
    let host = url.host_str().unwrap_or("").trim_start_matches("www.").to_ascii_lowercase();
    if order.name.is_empty() || order.name.eq_ignore_ascii_case(&host) {
        host
    } else if host.is_empty() {
        order.name.clone()
    } else {
        format!("{} ({host})", order.name)
    }
}

/// The script for the page that asks for the address, or None on every other page.
pub fn fill_script(order: &Order, url: &Url) -> Option<String> {
    let fill = order.fill.as_ref()?;
    let host = url.host_str()?.to_ascii_lowercase();
    if order.address.is_empty() || !is_web_page(url) || !fill.hosts.contains(&host) {
        return None;
    }
    Some(format!("{}({}, {}, {}, {});", FILL_SCRIPT.trim(), json!(fill.hosts), json!(fill.at), json!(fill.css), json!(order.address)))
}

#[cfg(test)]
mod tests {
    use super::*;

    const ADDRESS: &str = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";

    fn u(s: &str) -> Url {
        Url::parse(s).unwrap()
    }

    fn message(url: &str) -> serde_json::Value {
        json!({ "id": "a", "op": "pay", "url": url, "name": "Onramp.money", "address": ADDRESS, "done": "https://wallet.digamber.in/bought",
            "fill": { "hosts": ["onramp.money"], "at": "/main/buy", "css": "#walletAddressInput" } })
    }

    fn order() -> Order {
        parse(&message("https://onramp.money/main/buy/?appId=1").to_string()).unwrap()
    }

    #[test]
    fn reads_what_the_wallet_sends() {
        let o = order();
        assert_eq!(o.url.host_str(), Some("onramp.money"));
        assert_eq!(o.address, ADDRESS);
        let mut plain = message("https://sell.moonpay.com/");
        plain["fill"] = serde_json::Value::Null;
        plain["address"] = json!("");
        assert_eq!(parse(&plain.to_string()).unwrap().fill, None);
    }

    #[test]
    fn refuses_everything_else() {
        for url in ["http://onramp.money/", "https://user@onramp.money/", "https://onramp.money:8443/", "https://www.digamber.in/", "https://wallet.digamber.in/", "file:///C:/x", "javascript:alert(1)"] {
            assert_eq!(parse(&message(url).to_string()), None, "{url}");
        }
        let mut m = message("https://onramp.money/");
        m["done"] = json!("https://evil.example/bought");
        assert_eq!(parse(&m.to_string()), None);
        let mut m = message("https://onramp.money/");
        m["address"] = json!("0x1'); alert(1); ('");
        assert_eq!(parse(&m.to_string()), None);
        let mut m = message("https://onramp.money/");
        m["fill"]["hosts"] = json!(["evil"]);
        assert_eq!(parse(&m.to_string()), None);
        assert_eq!(parse("nonsense"), None);
    }

    #[test]
    fn follows_the_order_and_comes_back() {
        let o = order();
        assert_eq!(step(&o, &u("https://onramp.money/main/buy/")), Step::Load);
        assert_eq!(step(&o, &u("https://acs.bank.example/3ds")), Step::Load);
        assert_eq!(step(&o, &u("http://bank.example/x")), Step::Upgrade(u("https://bank.example/x")));
        assert_eq!(step(&o, &u("https://wallet.digamber.in/bought?orderId=1&status=success")), Step::Back(Some("https://wallet.digamber.in/bought?orderId=1&status=success".into())));
        assert_eq!(step(&o, &u("https://wallet.digamber.in/bought/")), Step::Back(Some("https://wallet.digamber.in/bought/".into())));
        assert_eq!(step(&o, &u("https://wallet.digamber.in/")), Step::Back(None));
        assert_eq!(step(&o, &u("https://www.digamber.in/bought")), Step::Back(None));
        assert_eq!(step(&o, &u("http://tauri.localhost/settings.html")), Step::Ignore);
        assert_eq!(step(&o, &u("mailto:help@onramp.money")), Step::Outside);
        assert_eq!(step(&o, &u("ms-settings:privacy")), Step::Ignore);
        assert_eq!(step(&o, &u("digamberwallet://wc")), Step::Ignore);
        assert!(may_open(&u("https://acs.bank.example/3ds")));
        assert!(!may_open(&u("https://wallet.digamber.in/")));
        assert!(!may_open(&u("ms-settings:privacy")));
    }

    #[test]
    fn shows_where_the_user_is() {
        let o = order();
        assert_eq!(title(&o, &u("https://onramp.money/main/buy/")), "onramp.money");
        assert_eq!(title(&o, &u("https://www.bank.example/3ds")), "Onramp.money (bank.example)");
    }

    #[test]
    fn fills_only_on_the_companys_page() {
        let o = order();
        let script = fill_script(&o, &u("https://onramp.money/main/buy/")).unwrap();
        assert!(script.starts_with("(function (hosts, at, css, address) {"));
        assert!(script.ends_with(&format!("}})([\"onramp.money\"], \"/main/buy\", \"#walletAddressInput\", \"{ADDRESS}\");")));
        assert_eq!(fill_script(&o, &u("https://acs.bank.example/3ds")), None);
        assert_eq!(fill_script(&o, &u("https://onramp.money.evil.example/main/buy")), None);
    }
}

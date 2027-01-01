use base64::{Engine, engine::general_purpose::STANDARD};
use reqwest::{Client, Method, Url, header, redirect::Policy};
use rustls::{
    ClientConfig, Error as RustlsError, PeerIncompatible,
    client::{EchConfig, EchMode},
    crypto::aws_lc_rs,
    internal::msgs::codec::Codec,
};
#[cfg(not(target_os = "android"))]
use rustls_platform_verifier::BuilderVerifierExt;
use serde_json::{Value, json};
use std::{
    error::Error,
    ffi::{CStr, CString, c_char},
    fs,
    net::{IpAddr, SocketAddr},
    path::{Path, PathBuf},
    sync::Arc,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::{
    net::TcpStream,
    runtime::Runtime,
    sync::{Mutex, watch},
    task::JoinSet,
    time::timeout,
};
use tokio_rustls::TlsConnector;

type Result<T> = std::result::Result<T, Box<dyn Error + Send + Sync>>;
const HOSTS: [&str; 5] = [
    "www.v2ex.com",
    "edge.v2ex.com",
    "cdn.v2ex.com",
    "i.v2ex.co",
    "i.v2ex.com",
];

const RANK_CONCURRENCY: usize = 6;
const RANK_PER_IP_TIMEOUT: Duration = Duration::from_secs(3);
const RANK_EARLY_GOOD_NODES: usize = 3;
const RANK_EARLY_GRACE: Duration = Duration::from_millis(400);
const RANK_HARD_DEADLINE: Duration = Duration::from_secs(6);
const RANK_MAX_PERSIST_AGE_MS: u64 = 24 * 60 * 60 * 1000;
const RANK_SWR_INTERVAL_MS: u64 = 30 * 60 * 1000;

const DOH_FALLBACK_URLS: [&str; 3] = [
    "https://dns.alidns.com/resolve?name=cloudflare-ech.com&type=65",
    "https://223.5.5.5/resolve?name=cloudflare-ech.com&type=65",
    "https://dns.alidns.com/resolve?name=crypto.cloudflare.com&type=65",
];

fn extract_quoted_param<'a>(data: &'a str, key: &str) -> Option<&'a str> {
    let mut rest = data;
    while let Some(idx) = rest.find(key) {
        let valid_boundary = idx == 0 || rest.as_bytes()[idx - 1].is_ascii_whitespace();
        let after = &rest[idx + key.len()..];
        if valid_boundary {
            if let Some(quoted) = after.strip_prefix('"') {
                if let Some(end) = quoted.find('"') {
                    return Some(&quoted[..end]);
                }
            }
        }
        rest = after;
    }
    None
}

fn build_synthetic_feed_json(ech: &str, ips: &[SocketAddr], ttl: u64, source: &str) -> Value {
    let mut v4 = vec![];
    let mut v6 = vec![];
    for addr in ips {
        match addr.ip() {
            IpAddr::V4(ip) => v4.push(json!(ip.to_string())),
            IpAddr::V6(ip) => v6.push(json!(ip.to_string())),
        }
    }
    json!({
        "ttl": ttl,
        "max_stale": 86400,
        "source": source,
        "routes": [{
            "name": "v2ex.com",
            "wildcard": true,
            "v4": v4,
            "v6": v6,
            "ech": ech,
            "ttl": ttl
        }]
    })
}

fn extract_retry_configs(err: &std::io::Error) -> Option<Vec<u8>> {
    let rustls_err = err.get_ref()?.downcast_ref::<RustlsError>()?;
    if let RustlsError::PeerIncompatible(
        PeerIncompatible::ServerRejectedEncryptedClientHello(Some(configs)),
    ) = rustls_err
    {
        if !configs.is_empty() {
            return Some(configs.get_encoding());
        }
    }
    None
}

fn parse_feed_url(raw: &str) -> Result<Url> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("missing feed url".into());
    }
    let parsed = Url::parse(trimmed)?;
    if parsed.scheme() != "https"
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.host_str().is_none()
    {
        return Err("invalid feed url".into());
    }
    Ok(parsed)
}

fn allowed(url: &Url) -> bool {
    url.scheme() == "https"
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && url.host_str().is_some_and(|h| HOSTS.contains(&h))
}

fn candidate(ip: &IpAddr) -> bool {
    match ip {
        IpAddr::V4(a) => matches!(
            a.octets(),
            [172, 64..=71, ..] | [104, 16..=27, ..] | [162, 158..=159, ..]
        ),
        IpAddr::V6(a) => matches!(a.segments(), [0x2606, 0x4700, ..] | [0x2a06, 0x98c1, ..]),
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

#[derive(Clone)]
struct Feed {
    data: Value,
    fetched: u64,
    expires: u64,
    until: u64,
    saved: bool,
    local: bool,
    source: String,
    ips: Vec<SocketAddr>,
    ranked_at: Option<u64>,
    ranked_nodes: Vec<(Duration, SocketAddr)>,
    tls: ClientConfig,
}

impl Feed {
    fn parse(data: &Value, fetched: u64, local: bool) -> Result<Self> {
        Self::parse_with_source(data, fetched, local, None)
    }

    fn parse_with_source(
        data: &Value,
        fetched: u64,
        local: bool,
        source_override: Option<&str>,
    ) -> Result<Self> {
        if fetched == 0 || fetched > now_ms() {
            return Err("invalid date".into());
        }
        let routes = data["routes"].as_array().ok_or("no route")?;
        let route = routes
            .iter()
            .find(|r| matches!(r["name"].as_str(), Some("v2ex.com" | "www.v2ex.com")))
            .or_else(|| routes.iter().find(|r| r["name"] == "linux.do"))
            .or_else(|| {
                routes
                    .iter()
                    .find(|r| r["ech"].as_str().is_some_and(|s| !s.is_empty()))
            })
            .ok_or("no route")?;
        let ttl = data["ttl"]
            .as_u64()
            .ok_or("ttl")?
            .min(route["ttl"].as_u64().ok_or("ttl")?)
            .min(3600);
        if ttl == 0 {
            return Err("expired".into());
        }
        let mut ips = vec![];
        for key in ["v4", "v6"] {
            for raw in route[key].as_array().into_iter().flatten().take(6) {
                if let Some(ip) = raw.as_str().and_then(|s| s.parse().ok()).filter(candidate) {
                    let addr = SocketAddr::new(ip, 443);
                    if !ips.contains(&addr) {
                        ips.push(addr);
                    }
                }
            }
        }
        if ips.is_empty() {
            return Err("no IP".into());
        }
        let ech = EchConfig::new(
            STANDARD.decode(route["ech"].as_str().ok_or("ech")?)?.into(),
            aws_lc_rs::hpke::ALL_SUPPORTED_SUITES,
        )?;
        let mut tls = build_ech_tls(ech)?;
        tls.alpn_protocols = vec![b"h2".to_vec(), b"http/1.1".to_vec()];
        let expires = fetched + ttl * 1000;
        let stale = data["max_stale"].as_u64().unwrap_or(0).min(86400);
        let source = source_override
            .or_else(|| data["source"].as_str().filter(|s| !s.is_empty()))
            .unwrap_or("feed")
            .to_owned();
        Ok(Self {
            data: data.clone(),
            fetched,
            expires,
            until: expires + stale * 1000,
            saved: local,
            local,
            source,
            ips,
            ranked_at: None,
            ranked_nodes: vec![],
            tls,
        })
    }

    fn with_retry_ech(&self, retry_bytes: &[u8], now: u64) -> Result<Self> {
        let ech_b64 = STANDARD.encode(retry_bytes);
        let synthetic = build_synthetic_feed_json(&ech_b64, &self.ips, 3600, "retry");
        Self::parse_with_source(&synthetic, now, false, Some("retry"))
    }

    fn parse_doh_json(data: &Value, existing_ips: &[SocketAddr], now: u64) -> Result<Self> {
        if data["Status"].as_i64() != Some(0) {
            return Err("doh status".into());
        }
        let answers = data["Answer"].as_array().ok_or("doh answer")?;
        for item in answers {
            if item["type"].as_u64() != Some(65) {
                continue;
            }
            let Some(record) = item["data"].as_str() else {
                continue;
            };
            let Some(ech) = extract_quoted_param(record, "ech=").map(str::trim) else {
                continue;
            };
            if ech.is_empty() {
                continue;
            }
            let mut merged = existing_ips.to_vec();
            for key in ["ipv4hint=", "ipv6hint="] {
                if let Some(raw_list) = extract_quoted_param(record, key) {
                    for token in raw_list.split(',') {
                        if let Some(ip) = token.trim().parse::<IpAddr>().ok().filter(candidate) {
                            let addr = SocketAddr::new(ip, 443);
                            if !merged.contains(&addr) {
                                merged.push(addr);
                            }
                        }
                    }
                }
            }
            merged.truncate(12);
            if merged.is_empty() {
                continue;
            }
            let ttl = item["TTL"].as_u64().unwrap_or(600).clamp(300, 3600);
            let synthetic = build_synthetic_feed_json(ech, &merged, ttl, "doh");
            return Self::parse_with_source(&synthetic, now, false, Some("doh"));
        }
        Err("doh no ech record".into())
    }

    fn has_ips(&self) -> bool {
        !self.ips.is_empty()
    }

    fn set_ranked(&mut self, nodes: Vec<(Duration, SocketAddr)>, at: u64) {
        self.ranked_nodes = nodes;
        self.ranked_at = Some(at);
    }

    fn has_usable_ranked(&self, now: u64) -> bool {
        !self.ranked_nodes.is_empty()
            && self
                .ranked_at
                .is_some_and(|at| at <= now && now.saturating_sub(at) <= RANK_MAX_PERSIST_AGE_MS)
    }

    fn ranking_is_stale(&self, now: u64) -> bool {
        match self.ranked_at {
            Some(at) => at > now || now.saturating_sub(at) >= RANK_SWR_INTERVAL_MS,
            None => true,
        }
    }

    fn load(path: &Path) -> Result<Self> {
        if fs::metadata(path)?.len() > 131072 {
            return Err("cache size".into());
        }
        let record: Value = serde_json::from_slice(&fs::read(path)?)?;
        let mut feed = Self::parse(
            &record["data"],
            record["fetched"].as_u64().ok_or("date")?,
            true,
        )?;
        let now = now_ms();
        if let Some(ranked) = record.get("ranked").and_then(Value::as_object) {
            if let Some(at) = ranked
                .get("at")
                .and_then(Value::as_u64)
                .filter(|&t| t > 0 && t <= now && now.saturating_sub(t) <= RANK_MAX_PERSIST_AGE_MS)
            {
                let mut nodes = vec![];
                if let Some(list) = ranked.get("nodes").and_then(Value::as_array) {
                    for entry in list.iter().take(12) {
                        let Some(ip) = entry
                            .get("ip")
                            .and_then(Value::as_str)
                            .and_then(|s| s.parse::<IpAddr>().ok())
                            .filter(candidate)
                        else {
                            continue;
                        };
                        let addr = SocketAddr::new(ip, 443);
                        if !feed.ips.contains(&addr) || nodes.iter().any(|(_, existing)| *existing == addr)
                        {
                            continue;
                        }
                        let latency_ms = entry
                            .get("latency")
                            .and_then(Value::as_u64)
                            .unwrap_or(500)
                            .min(60_000);
                        nodes.push((Duration::from_millis(latency_ms), addr));
                    }
                }
                if !nodes.is_empty() {
                    nodes.sort_unstable();
                    feed.ranked_at = Some(at);
                    feed.ranked_nodes = nodes;
                }
            }
        }
        Ok(feed)
    }

    fn save(&self, path: &Path) -> Result<()> {
        let temp = path.with_extension("tmp");
        let mut payload = json!({"data": self.data, "fetched": self.fetched});
        if let Some(at) = self.ranked_at {
            if !self.ranked_nodes.is_empty() {
                let nodes: Vec<_> = self
                    .ranked_nodes
                    .iter()
                    .take(12)
                    .map(|(latency, addr)| {
                        json!({"ip": addr.ip().to_string(), "latency": latency.as_millis() as u64})
                    })
                    .collect();
                payload["ranked"] = json!({"at": at, "nodes": nodes});
            }
        }
        fs::write(&temp, serde_json::to_vec(&payload)?)?;
        fs::rename(temp, path)?;
        Ok(())
    }

    fn usable(&self, now: u64) -> bool {
        (self.fetched..self.until).contains(&now)
    }

    async fn fetch(feed_url: &str) -> Result<Self> {
        let target = parse_feed_url(feed_url)?;
        // Never share an authenticated client, cookie jar or headers with the routes server.
        let response = base()
            .timeout(Duration::from_secs(6))
            .build()?
            .get(target)
            .send()
            .await?
            .error_for_status()?;
        let data = read_body(response, 65536).await?;
        Self::parse_with_source(&serde_json::from_slice(&data)?, now_ms(), false, Some("feed"))
    }

    async fn fetch_doh_fallback(existing_ips: &[SocketAddr]) -> Result<Self> {
        let mut last_err: Option<Box<dyn Error + Send + Sync>> = None;
        for url in DOH_FALLBACK_URLS {
            let attempt: Result<Self> = async {
                let response = base()
                    .timeout(Duration::from_secs(6))
                    .build()?
                    .get(url)
                    .header(header::ACCEPT, "application/dns-json")
                    .send()
                    .await?
                    .error_for_status()?;
                let body = read_body(response, 65536).await?;
                let json: Value = serde_json::from_slice(&body)?;
                Self::parse_doh_json(&json, existing_ips, now_ms())
            }
            .await;
            match attempt {
                Ok(feed) => return Ok(feed),
                Err(err) => last_err = Some(err),
            }
        }
        Err(last_err.unwrap_or_else(|| "doh fallback failed".into()))
    }

    async fn tested_with_retry(
        &self,
        network: u64,
        preferred: Option<IpAddr>,
    ) -> Result<(Option<Feed>, Route)> {
        let (nodes, retry_bytes) = self.rank().await?;
        if !nodes.is_empty() {
            return Ok((None, self.route(network, nodes, preferred)?));
        }
        if let Some(bytes) = retry_bytes {
            let healed = self.with_retry_ech(&bytes, now_ms())?;
            let (healed_nodes, _) = healed.rank().await?;
            if !healed_nodes.is_empty() {
                let route = healed.route(network, healed_nodes, preferred)?;
                return Ok((Some(healed), route));
            }
        }
        Err("no usable IP".into())
    }

    async fn rank(&self) -> Result<(Vec<(Duration, SocketAddr)>, Option<Vec<u8>>)> {
        let connector = TlsConnector::from(Arc::new(self.tls.clone()));
        let mut pending = JoinSet::new();
        let mut nodes = vec![];
        let mut retry_bytes: Option<Vec<u8>> = None;
        let mut ips = self.ips.iter().copied();
        let hard_deadline = tokio::time::Instant::now() + RANK_HARD_DEADLINE;
        let mut deadline = hard_deadline;
        loop {
            for ip in ips.by_ref().take(RANK_CONCURRENCY.saturating_sub(pending.len())) {
                let connector = connector.clone();
                pending.spawn(async move {
                    let start = Instant::now();
                    timeout(RANK_PER_IP_TIMEOUT, async {
                        let tcp = TcpStream::connect(ip).await.ok()?;
                        let server_name = HOSTS[0].try_into().ok()?;
                        match connector.connect(server_name, tcp).await {
                            Ok(_) => Some(Ok((start.elapsed(), ip))),
                            Err(err) => extract_retry_configs(&err).map(Err),
                        }
                    })
                    .await
                    .ok()
                    .flatten()
                });
            }
            if pending.is_empty() {
                break;
            }
            match tokio::time::timeout_at(deadline, pending.join_next()).await {
                Err(_) => {
                    pending.abort_all();
                    break;
                }
                Ok(None) => break,
                Ok(Some(Ok(Some(Ok(node))))) => {
                    nodes.push(node);
                    if nodes.len() == RANK_EARLY_GOOD_NODES {
                        let early = tokio::time::Instant::now() + RANK_EARLY_GRACE;
                        if early < deadline {
                            deadline = early;
                        }
                    }
                }
                Ok(Some(Ok(Some(Err(bytes))))) if retry_bytes.is_none() => {
                    retry_bytes = Some(bytes)
                }
                Ok(_) => (),
            }
        }
        nodes.sort_unstable();
        Ok((nodes, retry_bytes))
    }

    fn route(
        &self,
        network: u64,
        nodes: Vec<(Duration, SocketAddr)>,
        preferred: Option<IpAddr>,
    ) -> Result<Route> {
        let pinned = nodes.iter().find(|(_, addr)| Some(addr.ip()) == preferred);
        let (delay, addr) = pinned.or_else(|| nodes.first()).ok_or("no usable IP")?;
        let addresses: Vec<_> = if pinned.is_some() {
            vec![*addr]
        } else {
            nodes.iter().take(3).map(|n| n.1).collect()
        };
        let choices: Vec<_> = nodes
            .iter()
            .map(|(latency, ip)| json!({"ip":ip.ip().to_string(),"latency":latency.as_millis()}))
            .collect();
        let mut builder = base().tls_backend_preconfigured(self.tls.clone());
        for host in HOSTS {
            builder = builder.resolve_to_addrs(host, &addresses);
        }
        Ok(Route {
            network,
            client: builder.build()?,
            info: json!({"ip":addr.ip().to_string(),"latency":delay.as_millis(),"manual":pinned.is_some(),"total":self.ips.len(),"nodes":choices}),
            pinned: pinned.map(|n| n.1.ip()),
            nodes,
        })
    }
}

#[cfg(not(target_os = "android"))]
fn build_ech_tls(ech: EchConfig) -> Result<ClientConfig> {
    Ok(
        ClientConfig::builder_with_provider(aws_lc_rs::default_provider().into())
            .with_ech(EchMode::Enable(ech))?
            .with_platform_verifier()?
            .with_no_client_auth(),
    )
}

#[cfg(target_os = "android")]
fn android_root_store() -> rustls::RootCertStore {
    let mut roots = rustls::RootCertStore::empty();
    roots.add_parsable_certificates(
        webpki_root_certs::TLS_SERVER_ROOT_CERTS
            .iter()
            .cloned(),
    );
    roots
}

#[cfg(target_os = "android")]
fn build_ech_tls(ech: EchConfig) -> Result<ClientConfig> {
    Ok(
        ClientConfig::builder_with_provider(aws_lc_rs::default_provider().into())
            .with_ech(EchMode::Enable(ech))?
            .with_root_certificates(android_root_store())
            .with_no_client_auth(),
    )
}

#[cfg(target_os = "android")]
fn android_base_tls() -> ClientConfig {
    let mut tls = ClientConfig::builder_with_provider(aws_lc_rs::default_provider().into())
        .with_safe_default_protocol_versions()
        .expect("rustls default protocol versions")
        .with_root_certificates(android_root_store())
        .with_no_client_auth();
    tls.alpn_protocols = vec![b"h2".to_vec(), b"http/1.1".to_vec()];
    tls
}

fn base() -> reqwest::ClientBuilder {
    let builder = Client::builder()
        .https_only(true)
        .no_proxy()
        .redirect(Policy::none())
        .retry(reqwest::retry::never())
        .connect_timeout(Duration::from_secs(3))
        .timeout(Duration::from_secs(12))
        .pool_idle_timeout(Duration::from_secs(30));
    #[cfg(target_os = "android")]
    {
        builder.tls_backend_preconfigured(android_base_tls())
    }
    #[cfg(not(target_os = "android"))]
    {
        builder
    }
}

struct Route {
    network: u64,
    client: Client,
    info: Value,
    pinned: Option<IpAddr>,
    nodes: Vec<(Duration, SocketAddr)>,
}

struct BackgroundRefreshPlan {
    generation: u64,
    network: u64,
    preferred: Option<IpAddr>,
    path: Option<PathBuf>,
    feed_url: String,
    refresh_feed: bool,
    fallback_feed: Option<Feed>,
}

#[derive(Default)]
struct Cache {
    loaded: bool,
    generation: u64,
    retry_at: u64,
    failed: bool,
    force_refresh: bool,
    bg_refreshing: bool,
    feed: Option<Feed>,
    route: Option<Arc<Route>>,
}

impl Cache {
    fn status(&self) -> Value {
        let mut info = self
            .route
            .as_ref()
            .map(|r| r.info.clone())
            .unwrap_or(json!({}));
        if let Some(f) = &self.feed {
            let mut cache_info = json!({"fetched":f.fetched,"expires":f.expires,"until":f.until,
                "local":f.local || self.failed,"saved":f.saved,"failed":self.failed,"source":f.source});
            if let Some(ranked_at) = f.ranked_at {
                cache_info["rankedAt"] = json!(ranked_at);
            }
            info["cache"] = cache_info;
        }
        info
    }

    async fn select(
        &mut self,
        action: &str,
        network: u64,
        selection: Option<&str>,
        path: Option<&Path>,
        feed_url: &str,
    ) -> Result<(Option<Arc<Route>>, Option<BackgroundRefreshPlan>)> {
        if action == "clear" {
            if let Some(path) = path {
                match fs::remove_file(path) {
                    Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.into()),
                    _ => {}
                }
            }
            let next_generation = self.generation.wrapping_add(1);
            *self = Self::default();
            self.generation = next_generation;
            return Ok((None, None));
        }
        if !self.loaded {
            self.loaded = true;
            self.feed = path.and_then(|p| Feed::load(p).ok());
        }
        let now = now_ms();
        let has_ips = self.feed.as_ref().is_some_and(|f| f.has_ips());
        let usable = self.feed.as_ref().is_some_and(|f| f.usable(now));
        let fresh = usable && self.feed.as_ref().is_some_and(|f| now < f.expires);
        let network_changed = self.route.as_ref().is_some_and(|r| r.network != network);
        let previous_pinned = self.route.as_ref().and_then(|r| r.pinned);
        if !has_ips || network_changed {
            self.route = None;
        }
        if self.route.is_none() && usable && !self.force_refresh {
            if let Some(feed) = self.feed.as_ref().filter(|f| f.has_usable_ranked(now)) {
                if let Ok(hydrated) = feed.route(network, feed.ranked_nodes.clone(), previous_pinned)
                {
                    self.route = Some(Arc::new(hydrated));
                }
            }
        }
        if action == "read" {
            return Ok((self.route.clone(), None));
        }
        let preferred = self.route.as_ref().and_then(|r| r.pinned).or(previous_pinned);
        if action == "select" {
            let route = self.route.as_ref().ok_or("expired")?;
            let ip = match selection {
                Some("") => None,
                Some(raw) => Some(raw.parse::<IpAddr>()?),
                None => return Err("missing IP".into()),
            };
            let next =
                self.feed
                    .as_ref()
                    .ok_or("expired")?
                    .route(network, route.nodes.clone(), ip)?;
            if next.pinned != ip {
                return Err("unknown node".into());
            }
            self.route = Some(Arc::new(next));
            return Ok((self.route.clone(), None));
        }
        if action == "request" && !self.force_refresh && usable {
            if let Some(route) = self.route.clone() {
                let stale_ranking = self.feed.as_ref().is_none_or(|f| f.ranking_is_stale(now));
                let needs_bg =
                    (!fresh || stale_ranking || network_changed) && !self.bg_refreshing && now >= self.retry_at;
                let bg_plan = if needs_bg {
                    self.bg_refreshing = true;
                    Some(BackgroundRefreshPlan {
                        generation: self.generation,
                        network,
                        preferred,
                        path: path.map(Path::to_path_buf),
                        feed_url: feed_url.to_owned(),
                        refresh_feed: !fresh,
                        fallback_feed: self.feed.clone(),
                    })
                } else {
                    None
                };
                return Ok((Some(route), bg_plan));
            }
        }
        let refresh = action == "refresh"
            || self.force_refresh
            || !has_ips
            || (!fresh && now >= self.retry_at);
        if !refresh && self.route.is_some() && action != "reselect" {
            return Ok((self.route.clone(), None));
        }
        if refresh {
            let update: Result<_> = async {
                let feed = Feed::fetch(feed_url).await?;
                let (healed, route) = feed.tested_with_retry(network, preferred).await?;
                Ok((healed.unwrap_or(feed), route))
            }
            .await;
            match update {
                Ok((mut feed, route)) => {
                    feed.set_ranked(route.nodes.clone(), now_ms());
                    feed.saved = path.is_some_and(|p| feed.save(p).is_ok());
                    self.feed = Some(feed);
                    self.route = Some(Arc::new(route));
                    self.force_refresh = false;
                    self.failed = false;
                    self.retry_at = 0;
                    return Ok((self.route.clone(), None));
                }
                Err(_) => {
                    self.failed = true;
                }
            }
        }
        // An old connection does not prove that a new handshake with a stale key succeeds.
        self.route = None;
        if let Some(feed) = self.feed.as_ref().filter(|f| f.has_ips()) {
            if let Ok((healed, route)) = feed.tested_with_retry(network, preferred).await {
                let mut updated_feed = healed.unwrap_or_else(|| feed.clone());
                updated_feed.set_ranked(route.nodes.clone(), now_ms());
                updated_feed.saved = path.is_some_and(|p| updated_feed.save(p).is_ok());
                self.feed = Some(updated_feed);
                self.force_refresh = false;
                self.route = Some(Arc::new(route));
                if refresh {
                    self.retry_at = now_ms() + 60000;
                }
                return Ok((self.route.clone(), None));
            }
        }
        let existing_ips = self
            .feed
            .as_ref()
            .map(|f| f.ips.as_slice())
            .unwrap_or(&[]);
        let doh_feed = Feed::fetch_doh_fallback(existing_ips).await?;
        let (healed, route) = doh_feed.tested_with_retry(network, preferred).await?;
        let mut final_feed = healed.unwrap_or(doh_feed);
        final_feed.set_ranked(route.nodes.clone(), now_ms());
        final_feed.saved = path.is_some_and(|p| final_feed.save(p).is_ok());
        self.feed = Some(final_feed);
        self.force_refresh = false;
        self.route = Some(Arc::new(route));
        if refresh {
            self.retry_at = now_ms() + 60000;
        }
        Ok((self.route.clone(), None))
    }
}

async fn read_body(mut res: reqwest::Response, limit: usize) -> Result<Vec<u8>> {
    let mut body = Vec::new();
    while let Some(chunk) = res.chunk().await? {
        if body.len() + chunk.len() > limit {
            return Err("response too large".into());
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

async fn request(client: &Client, input: &Value, url: Url) -> Result<Value> {
    let method = match input["method"].as_str() {
        Some("GET") => Method::GET,
        Some("POST") => Method::POST,
        Some("PUT") => Method::PUT,
        Some("DELETE") => Method::DELETE,
        Some("PATCH") => Method::PATCH,
        _ => return Err("method".into()),
    };
    let mut req = client.request(method, url);
    for (key, value) in input["headers"].as_object().ok_or("headers")? {
        if !matches!(
            key.to_ascii_lowercase().as_str(),
            "host" | "connection" | "content-length" | "transfer-encoding" | "accept-encoding"
        ) {
            req = req.header(key, value.as_str().ok_or("value")?);
        }
    }
    if let Some(body) = input["body"].as_str() {
        req = req.body(body.to_owned());
    }
    let res = req.send().await?;
    let status = res.status().as_u16();
    let mut headers = serde_json::Map::new();
    for (name, value) in res.headers() {
        if let Ok(text) = value.to_str() {
            headers.insert(name.to_string(), json!(text));
        }
    }
    let cookies: Vec<_> = res
        .headers()
        .get_all(header::SET_COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok().map(str::to_owned))
        .collect();
    let body = read_body(res, 16 * 1024 * 1024).await?;
    let data = if input["binary"] == true {
        STANDARD.encode(body)
    } else {
        String::from_utf8_lossy(&body).into_owned()
    };
    Ok(json!({"status":status,"headers":headers,"cookies":cookies,"data":data}))
}

pub struct Session {
    runtime: Runtime,
    cache: Arc<Mutex<Cache>>,
}
pub struct Task(watch::Sender<bool>);

impl Session {
    async fn run_background_refresh(cache: Arc<Mutex<Cache>>, plan: BackgroundRefreshPlan) {
        let mut feed_fetch_failed = false;
        let resolved: Result<(Feed, Route)> = async {
            if plan.refresh_feed {
                match async {
                    let feed = Feed::fetch(&plan.feed_url).await?;
                    let (healed, route) = feed.tested_with_retry(plan.network, plan.preferred).await?;
                    Ok::<_, Box<dyn Error + Send + Sync>>((healed.unwrap_or(feed), route))
                }
                .await
                {
                    Ok(res) => return Ok(res),
                    Err(_) => {
                        feed_fetch_failed = true;
                    }
                }
            }
            if let Some(feed) = plan.fallback_feed.as_ref().filter(|f| f.has_ips()) {
                if let Ok((healed, route)) = feed.tested_with_retry(plan.network, plan.preferred).await {
                    return Ok((healed.unwrap_or_else(|| feed.clone()), route));
                }
            }
            let existing_ips = plan
                .fallback_feed
                .as_ref()
                .map(|f| f.ips.as_slice())
                .unwrap_or(&[]);
            let doh_feed = Feed::fetch_doh_fallback(existing_ips).await?;
            let (healed, route) = doh_feed.tested_with_retry(plan.network, plan.preferred).await?;
            Ok((healed.unwrap_or(doh_feed), route))
        }
        .await;

        let mut guard = cache.lock().await;
        guard.bg_refreshing = false;
        if guard.generation != plan.generation {
            return;
        }
        match resolved {
            Ok((mut feed, route)) => {
                feed.set_ranked(route.nodes.clone(), now_ms());
                feed.saved = plan.path.as_deref().is_some_and(|p| feed.save(p).is_ok());
                guard.feed = Some(feed);
                guard.route = Some(Arc::new(route));
                guard.force_refresh = false;
                guard.failed = feed_fetch_failed;
                guard.retry_at = if feed_fetch_failed { now_ms() + 60000 } else { 0 };
            }
            Err(_) => {
                if feed_fetch_failed {
                    guard.failed = true;
                }
                guard.retry_at = now_ms() + 60000;
            }
        }
    }

    async fn run(&self, input: Value) -> Result<Value> {
        let action = input["action"].as_str().ok_or("action")?;
        let url = if action == "request" {
            let url = Url::parse(input["url"].as_str().ok_or("url")?)?;
            if !allowed(&url) {
                return Err("host".into());
            }
            Some(url)
        } else {
            None
        };
        let network = input["network"].as_u64().ok_or("network")?;
        let mut cache = self.cache.lock().await;
        let path = input["cachePath"].as_str().map(Path::new);
        let feed_url = input["feedUrl"].as_str().unwrap_or("");
        let (route, bg_plan) = cache
            .select(action, network, input["ip"].as_str(), path, feed_url)
            .await?;
        let Some(url) = url else {
            return Ok(cache.status());
        };
        let route = route.ok_or("missing route")?;
        drop(cache);
        if let Some(plan) = bg_plan {
            let cache_arc = Arc::clone(&self.cache);
            self.runtime.spawn(async move {
                Self::run_background_refresh(cache_arc, plan).await;
            });
        }
        let result = request(&route.client, &input, url).await;
        if result.is_err() {
            // Only the next independent request may refresh. Never replay a submitted action.
            let mut cache = self.cache.lock().await;
            if cache.route.as_ref().is_some_and(|r| Arc::ptr_eq(r, &route)) {
                cache.route = None;
                cache.force_refresh = true;
            }
        }
        result
    }
}

// Swift retains both owners throughout each call. Each allocation has one matching release.
#[unsafe(no_mangle)]
pub extern "C" fn v2ech_open() -> *mut Session {
    match tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
    {
        Ok(runtime) => Box::into_raw(Box::new(Session {
            runtime,
            cache: Arc::new(Mutex::default()),
        })),
        Err(_) => std::ptr::null_mut(),
    }
}
#[unsafe(no_mangle)]
pub extern "C" fn v2ech_task() -> *mut Task {
    Box::into_raw(Box::new(Task(watch::channel(false).0)))
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn v2ech_cancel(task: &Task) {
    task.0.send_replace(true);
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn v2ech_release(task: *mut Task) {
    unsafe { drop(Box::from_raw(task)) }
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn v2ech_close(session: *mut Session) {
    unsafe { drop(Box::from_raw(session)) }
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn v2ech_free(data: *mut c_char) {
    unsafe { drop(CString::from_raw(data)) }
}
fn run_json_bytes(session: &Session, task: &Task, raw: &[u8]) -> Result<Vec<u8>> {
    let input = serde_json::from_slice(raw)?;
    let mut cancel = task.0.subscribe();
    if *cancel.borrow() {
        return Err("cancelled".into());
    }
    let output = session.runtime.block_on(async {
        tokio::select! {
            biased;
            _=cancel.changed()=>Err("cancelled".into()),
            result=session.run(input)=>result,
        }
    })?;
    Ok(serde_json::to_vec(&output)?)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn v2ech_run(
    session: &Session,
    task: &Task,
    data: *const c_char,
) -> *mut c_char {
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| -> Result<CString> {
        let bytes = unsafe { CStr::from_ptr(data) }.to_bytes();
        let output = run_json_bytes(session, task, bytes)?;
        Ok(CString::new(output)?)
    }));
    match result {
        Ok(Ok(s)) => s.into_raw(),
        _ => std::ptr::null_mut(),
    }
}

#[cfg(target_os = "android")]
mod android_jni {
    use super::{
        Session, Task, run_json_bytes, v2ech_cancel, v2ech_close, v2ech_open, v2ech_release,
        v2ech_task,
    };
    use jni_sys::{JNIEnv, jbyte, jbyteArray, jclass, jlong, jsize};

    #[unsafe(no_mangle)]
    pub unsafe extern "system" fn Java_com_v2pal_ech_EchNative_nativeOpen(
        _env: *mut JNIEnv,
        _class: jclass,
    ) -> jlong {
        v2ech_open() as usize as jlong
    }

    #[unsafe(no_mangle)]
    pub unsafe extern "system" fn Java_com_v2pal_ech_EchNative_nativeClose(
        _env: *mut JNIEnv,
        _class: jclass,
        session: jlong,
    ) {
        if session != 0 {
            unsafe { v2ech_close(session as usize as *mut Session) };
        }
    }

    #[unsafe(no_mangle)]
    pub unsafe extern "system" fn Java_com_v2pal_ech_EchNative_nativeTask(
        _env: *mut JNIEnv,
        _class: jclass,
    ) -> jlong {
        v2ech_task() as usize as jlong
    }

    #[unsafe(no_mangle)]
    pub unsafe extern "system" fn Java_com_v2pal_ech_EchNative_nativeCancel(
        _env: *mut JNIEnv,
        _class: jclass,
        task: jlong,
    ) {
        if task != 0 {
            unsafe { v2ech_cancel(&*(task as usize as *const Task)) };
        }
    }

    #[unsafe(no_mangle)]
    pub unsafe extern "system" fn Java_com_v2pal_ech_EchNative_nativeRelease(
        _env: *mut JNIEnv,
        _class: jclass,
        task: jlong,
    ) {
        if task != 0 {
            unsafe { v2ech_release(task as usize as *mut Task) };
        }
    }

    #[unsafe(no_mangle)]
    pub unsafe extern "system" fn Java_com_v2pal_ech_EchNative_nativeRun(
        env: *mut JNIEnv,
        _class: jclass,
        session: jlong,
        task: jlong,
        input: jbyteArray,
    ) -> jbyteArray {
        if env.is_null() || session == 0 || task == 0 || input.is_null() {
            return std::ptr::null_mut();
        }
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let vtable = unsafe { &**env };
            let v1_1 = unsafe { &vtable.v1_1 };
            let get_len = v1_1.GetArrayLength;
            let get_region = v1_1.GetByteArrayRegion;
            let new_array = v1_1.NewByteArray;
            let set_region = v1_1.SetByteArrayRegion;

            let len = unsafe { get_len(env, input) };
            if len < 0 {
                return std::ptr::null_mut();
            }
            let mut raw = vec![0u8; len as usize];
            if len > 0 {
                unsafe { get_region(env, input, 0, len, raw.as_mut_ptr() as *mut jbyte) };
            }
            let session_ref = unsafe { &*(session as usize as *const Session) };
            let task_ref = unsafe { &*(task as usize as *const Task) };
            let output = match run_json_bytes(session_ref, task_ref, &raw) {
                Ok(bytes) => bytes,
                Err(err) => serde_json::to_vec(&serde_json::json!({
                    "__v2ech_error": format!("{err:?}"),
                }))
                .unwrap_or_default(),
            };
            let Ok(out_len) = jsize::try_from(output.len()) else {
                return std::ptr::null_mut();
            };
            let out_array = unsafe { new_array(env, out_len) };
            if out_array.is_null() {
                return std::ptr::null_mut();
            }
            if out_len > 0 {
                unsafe {
                    set_region(
                        env,
                        out_array,
                        0,
                        out_len,
                        output.as_ptr() as *const jbyte,
                    )
                };
            }
            out_array
        }));
        result.unwrap_or(std::ptr::null_mut())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_origins() {
        for host in HOSTS {
            assert!(allowed(&Url::parse(&format!("https://{host}/")).unwrap()));
        }
        for url in [
            "http://www.v2ex.com",
            "https://user@edge.v2ex.com",
            "https://www.v2ex.com:9000",
            "https://www.v2ex.com.evil.test",
        ] {
            assert!(!allowed(&Url::parse(url).unwrap()));
        }
    }
    #[test]
    fn filter_nodes() {
        for ip in [
            "127.0.0.1",
            "192.168.0.1",
            "::1",
            "::ffff:127.0.0.1",
            "172.72.0.1",
        ] {
            assert!(!candidate(&ip.parse().unwrap()));
        }
        for ip in ["172.64.0.1", "162.159.192.1", "2606:4700::1"] {
            assert!(candidate(&ip.parse().unwrap()));
        }
    }
    #[test]
    fn cache_roundtrip_and_boundaries() {
        let path = std::env::temp_dir().join(format!("ech-cache-{}.json", std::process::id()));
        let data = json!({"ttl":600,"serial":42,"max_stale":999999,"routes":[{"name":"linux.do","ttl":300,
            "v4":["172.64.0.1"],"ech":"AEX+DQBBiAAgACCnJYq/VZgs5o5FsiV+hWU0QxOUKt/q05Qci4Bpx/B7YwAEAAEAAQASY2xvdWRmbGFyZS1lY2guY29tAAA="}]});
        let fetched = now_ms() - 310000;
        Feed::parse(&data, fetched, false)
            .unwrap()
            .save(&path)
            .unwrap();
        let feed = Feed::load(&path).unwrap();
        assert_eq!(feed.data, data);
        assert_eq!(feed.expires, fetched + 300000);
        assert_eq!(feed.until, feed.expires + 86400000);
        assert!(feed.local && feed.saved && feed.usable(now_ms()));
        assert!(!feed.usable(fetched - 1));
        assert!(!feed.usable(feed.until));
        assert!(Feed::parse(&data, now_ms() + 60000, true).is_err());
        let mut cache = Cache::default();
        let runtime = Runtime::new().unwrap();
        runtime
            .block_on(cache.select("read", 0, None, Some(&path), ""))
            .unwrap();
        assert_eq!(cache.status()["cache"]["fetched"], fetched);
        fs::write(&path, b"{").unwrap();
        assert!(Feed::load(&path).is_err());
        runtime
            .block_on(cache.select("clear", 0, None, Some(&path), ""))
            .unwrap();
        assert!(!path.exists());
        assert_eq!(cache.status(), json!({}));
    }

    #[test]
    fn validates_feed_url() {
        assert!(parse_feed_url("https://routes.example.com/v1/routes").is_ok());
        for bad in [
            "",
            "http://routes.example.com/v1/routes",
            "https://user@routes.example.com/v1/routes",
            "not-a-url",
        ] {
            assert!(parse_feed_url(bad).is_err());
        }
    }

    #[test]
    fn parses_doh_type65_and_merges_existing_ips() {
        let doh = json!({
            "Status": 0,
            "Answer": [{
                "name": "cloudflare-ech.com.",
                "TTL": 250,
                "type": 65,
                "data": "1 . alpn=\"h3,h2\" ipv4hint=\"104.18.10.118,127.0.0.1\" ech=\"AEX+DQBBiAAgACCnJYq/VZgs5o5FsiV+hWU0QxOUKt/q05Qci4Bpx/B7YwAEAAEAAQASY2xvdWRmbGFyZS1lY2guY29tAAA=\" ipv6hint=\"2606:4700::6812:a76\""
            }]
        });
        let existing = vec!["172.64.229.173:443".parse().unwrap()];
        let feed = Feed::parse_doh_json(&doh, &existing, now_ms()).unwrap();
        assert_eq!(feed.source, "doh");
        assert!(feed.ips.contains(&"172.64.229.173:443".parse().unwrap()));
        assert!(feed.ips.contains(&"104.18.10.118:443".parse().unwrap()));
        assert!(feed.ips.contains(&"[2606:4700::6812:a76]:443".parse().unwrap()));
        assert!(!feed.ips.iter().any(|a| a.ip().is_loopback()));
    }

    #[test]
    fn retry_ech_preserves_ips_and_marks_source_retry() {
        let data = json!({"ttl":600,"max_stale":86400,"routes":[{"name":"linux.do","ttl":300,
            "v4":["172.64.0.1"],"ech":"AEX+DQBBiAAgACCnJYq/VZgs5o5FsiV+hWU0QxOUKt/q05Qci4Bpx/B7YwAEAAEAAQASY2xvdWRmbGFyZS1lY2guY29tAAA="}]});
        let base = Feed::parse(&data, now_ms() - 1000, false).unwrap();
        let retry_bytes = STANDARD
            .decode("AEX+DQBBiAAgACCnJYq/VZgs5o5FsiV+hWU0QxOUKt/q05Qci4Bpx/B7YwAEAAEAAQASY2xvdWRmbGFyZS1lY2guY29tAAA=")
            .unwrap();
        let healed = base.with_retry_ech(&retry_bytes, now_ms()).unwrap();
        assert_eq!(healed.source, "retry");
        assert_eq!(healed.ips, base.ips);
    }

    #[test]
    fn missing_or_bad_feed() {
        assert!(Feed::parse(&json!({}), now_ms(), false).is_err());
        assert!(Feed::parse(&json!({"ttl":600,"routes":[{"name":"linux.do","ttl":10,"v4":["172.64.0.1"],"ech":"bad"}]}),now_ms(),false).is_err());
    }

    #[test]
    fn persisted_ranked_nodes_hydrate_immediately_and_trigger_swr_when_stale() {
        let path = std::env::temp_dir().join(format!("ech-ranked-{}.json", std::process::id()));
        let data = json!({
            "ttl": 600,
            "max_stale": 86400,
            "routes": [{
                "name": "v2ex.com",
                "ttl": 300,
                "v4": ["172.64.0.1", "104.18.10.118"],
                "ech": "AEX+DQBBiAAgACCnJYq/VZgs5o5FsiV+hWU0QxOUKt/q05Qci4Bpx/B7YwAEAAEAAQASY2xvdWRmbGFyZS1lY2guY29tAAA="
            }]
        });
        let now = now_ms();
        let fetched = now - 310_000; // past 300s ttl, still inside 86400s max_stale
        let ranked_at = now - 60_000;
        let mut feed = Feed::parse(&data, fetched, false).unwrap();
        feed.set_ranked(
            vec![
                (Duration::from_millis(42), "104.18.10.118:443".parse().unwrap()),
                (Duration::from_millis(95), "172.64.0.1:443".parse().unwrap()),
            ],
            ranked_at,
        );
        feed.save(&path).unwrap();

        let loaded = Feed::load(&path).unwrap();
        assert_eq!(loaded.ranked_at, Some(ranked_at));
        assert_eq!(loaded.ranked_nodes.len(), 2);
        assert_eq!(
            loaded.ranked_nodes[0].1,
            "104.18.10.118:443".parse::<SocketAddr>().unwrap()
        );

        let mut cache = Cache::default();
        let runtime = Runtime::new().unwrap();
        // Cold-start read hydrates route immediately from persisted nodes
        let (read_route, read_bg) = runtime
            .block_on(cache.select("read", 0, None, Some(&path), ""))
            .unwrap();
        assert!(read_route.is_some());
        assert!(read_bg.is_none());
        assert_eq!(cache.status()["ip"], "104.18.10.118");
        assert_eq!(cache.status()["cache"]["rankedAt"], ranked_at);

        // Request with stale TTL returns hydrated route immediately + schedules SWR refresh
        let (req_route, bg_plan) = runtime
            .block_on(cache.select("request", 0, None, Some(&path), "https://routes.example/v1"))
            .unwrap();
        assert!(req_route.is_some());
        let plan = bg_plan.expect("expected background SWR refresh plan");
        assert!(plan.refresh_feed);
        assert_eq!(plan.network, 0);

        // Concurrent request while bg_refreshing is true returns route without spawning duplicate refresh
        let (req_route2, bg_plan2) = runtime
            .block_on(cache.select("request", 0, None, Some(&path), "https://routes.example/v1"))
            .unwrap();
        assert!(req_route2.is_some());
        assert!(bg_plan2.is_none());

        let _ = fs::remove_file(&path);
    }

    #[test]
    fn persisted_ranked_nodes_rejects_stale_and_unlisted_ips() {
        let path = std::env::temp_dir().join(format!("ech-ranked-filter-{}.json", std::process::id()));
        let data = json!({
            "ttl": 600,
            "max_stale": 86400,
            "routes": [{
                "name": "v2ex.com",
                "ttl": 600,
                "v4": ["172.64.0.1"],
                "ech": "AEX+DQBBiAAgACCnJYq/VZgs5o5FsiV+hWU0QxOUKt/q05Qci4Bpx/B7YwAEAAEAAQASY2xvdWRmbGFyZS1lY2guY29tAAA="
            }]
        });
        let now = now_ms();
        // Mix of valid IP, loopback IP, and unlisted IP
        fs::write(
            &path,
            serde_json::to_vec(&json!({
                "data": data,
                "fetched": now - 10_000,
                "ranked": {
                    "at": now - 5_000,
                    "nodes": [
                        {"ip": "127.0.0.1", "latency": 1},
                        {"ip": "104.18.10.118", "latency": 10},
                        {"ip": "172.64.0.1", "latency": 55}
                    ]
                }
            }))
            .unwrap(),
        )
        .unwrap();
        let loaded = Feed::load(&path).unwrap();
        assert_eq!(loaded.ranked_nodes.len(), 1);
        assert_eq!(loaded.ranked_nodes[0].1, "172.64.0.1:443".parse::<SocketAddr>().unwrap());

        // Expired ranked.at (>24h) is ignored
        fs::write(
            &path,
            serde_json::to_vec(&json!({
                "data": data,
                "fetched": now - 10_000,
                "ranked": {
                    "at": now - RANK_MAX_PERSIST_AGE_MS - 1_000,
                    "nodes": [{"ip": "172.64.0.1", "latency": 55}]
                }
            }))
            .unwrap(),
        )
        .unwrap();
        let stale = Feed::load(&path).unwrap();
        assert!(stale.ranked_at.is_none());
        assert!(stale.ranked_nodes.is_empty());

        let _ = fs::remove_file(&path);
    }
}

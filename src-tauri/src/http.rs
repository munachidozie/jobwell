// HTTP fetching for job-board APIs, FX, and job-by-link. The actual network
// happens here in Rust (no browser CORS wall). The frontend applies the
// robots.txt / politeness policy (the tested TS crawlPolicy) before calling;
// as defense-in-depth, we ALSO refuse the hard never-contact hosts here, so the
// backend can't be made to hit them regardless of the caller.
use serde::Serialize;
use std::time::Duration;

const USER_AGENT: &str = "jobwell/0.2.0";

// Hosts we never contact by policy (mirrors shared/crawlPolicy NEVER_CONTACT).
const NEVER_CONTACT: &[&str] = &[
    "linkedin.com",
    "indeed.com",
    "glassdoor.com",
    "ziprecruiter.com",
    "monster.com",
];

#[derive(Serialize)]
pub struct HttpResponse {
    pub ok: bool,
    pub status: u16,
    pub body: String,
    // Set when the request was refused/failed before/without a response.
    pub error: Option<String>,
}

fn host_of(url: &str) -> Option<String> {
    reqwest::Url::parse(url).ok().and_then(|u| u.host_str().map(|h| h.to_lowercase()))
}

fn is_never_contact(url: &str) -> bool {
    match host_of(url) {
        Some(host) => NEVER_CONTACT
            .iter()
            .any(|b| host == *b || host.ends_with(&format!(".{}", b))),
        None => false,
    }
}

fn refuse(msg: &str) -> HttpResponse {
    HttpResponse { ok: false, status: 0, body: String::new(), error: Some(msg.to_string()) }
}

// Perform a guarded GET. Returns status + body for any HTTP response; only a
// network-level failure or a policy refusal sets `error` with status 0.
pub fn get(url: &str) -> HttpResponse {
    // Only http(s).
    match reqwest::Url::parse(url) {
        Ok(u) if u.scheme() == "http" || u.scheme() == "https" => {}
        Ok(_) => return refuse("Only http(s) URLs are allowed."),
        Err(_) => return refuse("Invalid URL."),
    }
    if is_never_contact(url) {
        return refuse("This host is on JobWell's never-contact list.");
    }

    let client = match reqwest::blocking::Client::builder()
        .user_agent(USER_AGENT)
        .timeout(Duration::from_secs(20))
        .build()
    {
        Ok(c) => c,
        Err(e) => return refuse(&format!("HTTP client error: {}", e)),
    };

    match client.get(url).send() {
        Ok(resp) => {
            let status = resp.status().as_u16();
            let ok = resp.status().is_success();
            match resp.text() {
                Ok(body) => HttpResponse { ok, status, body, error: None },
                Err(e) => HttpResponse {
                    ok: false,
                    status,
                    body: String::new(),
                    error: Some(format!("Failed to read body: {}", e)),
                },
            }
        }
        Err(e) => refuse(&format!("Request failed: {}", e)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refuses_never_contact_hosts() {
        let r = get("https://www.linkedin.com/jobs/view/1");
        assert!(!r.ok);
        assert_eq!(r.status, 0);
        assert!(r.error.as_deref().unwrap_or("").contains("never-contact"));
    }

    #[test]
    fn refuses_non_http_schemes() {
        let r = get("file:///etc/passwd");
        assert!(!r.ok);
        assert!(r.error.is_some());
    }

    // Network-dependent; ignored by default. Run with:
    //   cargo test -- --ignored
    #[test]
    #[ignore]
    fn live_fx_fetch_returns_ngn() {
        let r = get("https://open.er-api.com/v6/latest/USD");
        assert!(r.ok, "fx fetch failed: {:?}", r.error);
        assert!(r.body.contains("\"NGN\""), "no NGN in body");
    }
}

// AI provider integration. The API key lives in the OS secret store (Windows
// Credential Manager etc.) via the keyring crate — never in the DB, never
// returned to the frontend. Chat calls are made HERE in Rust so the key is
// attached server-side and never crosses into the webview. Provider routing
// mirrors the old Electron ai.ts (Ollama, OpenAI-compatible incl. DeepSeek and
// LM Studio, Anthropic).
use serde::Serialize;
use serde_json::{json, Value};
use std::time::Duration;

const SERVICE: &str = "com.jobwell.app";
const ACCOUNT: &str = "ai-api-key";
const UA: &str = "jobwell/0.2.0";

fn entry() -> keyring::Result<keyring::Entry> {
    keyring::Entry::new(SERVICE, ACCOUNT)
}

// Generic OS-vault secret helpers (used for the sync passphrase too). Each
// secret is a separate keyring account under the JobWell service.
pub fn secret_exists(account: &str) -> bool {
    match keyring::Entry::new(SERVICE, account) {
        Ok(e) => matches!(e.get_password(), Ok(k) if !k.is_empty()),
        Err(_) => false,
    }
}

pub fn secret_store(account: &str, value: &str) -> Result<(), String> {
    let e = keyring::Entry::new(SERVICE, account).map_err(|e| e.to_string())?;
    if value.is_empty() {
        let _ = e.delete_credential();
        return Ok(());
    }
    e.set_password(value).map_err(|e| e.to_string())
}

pub fn secret_get(account: &str) -> Option<String> {
    keyring::Entry::new(SERVICE, account)
        .ok()
        .and_then(|e| e.get_password().ok())
        .filter(|k| !k.is_empty())
}

pub fn secret_delete(account: &str) -> Result<(), String> {
    if let Ok(e) = keyring::Entry::new(SERVICE, account) {
        let _ = e.delete_credential();
    }
    Ok(())
}

pub fn has_api_key() -> bool {
    match entry() {
        Ok(e) => matches!(e.get_password(), Ok(k) if !k.is_empty()),
        Err(_) => false,
    }
}

pub fn store_api_key(key: &str) -> Result<(), String> {
    let e = entry().map_err(|e| e.to_string())?;
    if key.is_empty() {
        let _ = e.delete_credential();
        return Ok(());
    }
    e.set_password(key).map_err(|e| e.to_string())
}

pub fn clear_api_key() -> Result<(), String> {
    if let Ok(e) = entry() {
        let _ = e.delete_credential();
    }
    Ok(())
}

fn read_api_key() -> Option<String> {
    entry().ok().and_then(|e| e.get_password().ok()).filter(|k| !k.is_empty())
}

#[derive(Serialize)]
pub struct AiResult {
    pub ok: bool,
    pub text: String,
    #[serde(rename = "usedProvider")]
    pub used_provider: String,
}

fn ai_err(provider: &str, text: impl Into<String>) -> AiResult {
    AiResult { ok: false, text: text.into(), used_provider: provider.to_string() }
}

fn client() -> Result<reqwest::blocking::Client, String> {
    reqwest::blocking::Client::builder()
        .user_agent(UA)
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|e| e.to_string())
}

// OpenAI-compatible defaults (base, model, whether a key is required).
fn openai_defaults(provider: &str) -> (&'static str, &'static str, bool) {
    match provider {
        "openai" => ("https://api.openai.com", "gpt-4o-mini", true),
        "deepseek" => ("https://api.deepseek.com", "deepseek-chat", true),
        _ => ("http://127.0.0.1:1234", "local-model", false), // lmstudio
    }
}

pub fn chat(provider: &str, model: Option<&str>, base_url: Option<&str>, system: &str, user: &str) -> AiResult {
    let result = (|| -> Result<AiResult, String> {
        match provider {
            "none" => Ok(ai_err(
                "none",
                "No AI provider is configured. Set one in Settings to use this feature.",
            )),
            "ollama" => chat_ollama(model, base_url, system, user),
            "lmstudio" | "openai" | "deepseek" => {
                chat_openai_compatible(provider, model, base_url, system, user)
            }
            "anthropic" => chat_anthropic(model, base_url, system, user),
            other => Ok(ai_err(other, "Unknown provider.")),
        }
    })();
    result.unwrap_or_else(|e| ai_err(provider, format!("AI request failed: {}", e)))
}

fn chat_ollama(model: Option<&str>, base_url: Option<&str>, system: &str, user: &str) -> Result<AiResult, String> {
    let base = base_url.unwrap_or("http://127.0.0.1:11434");
    let body = json!({
        "model": model.unwrap_or("llama3"),
        "stream": false,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ],
    });
    let resp = client()?
        .post(format!("{}/api/chat", base))
        .json(&body)
        .send()
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Ollama HTTP {}", resp.status().as_u16()));
    }
    let data: Value = resp.json().map_err(|e| e.to_string())?;
    let text = data["message"]["content"].as_str().unwrap_or("").to_string();
    Ok(AiResult { ok: true, text, used_provider: "ollama".into() })
}

fn chat_openai_compatible(
    provider: &str,
    model: Option<&str>,
    base_url: Option<&str>,
    system: &str,
    user: &str,
) -> Result<AiResult, String> {
    let (def_base, def_model, needs_key) = openai_defaults(provider);
    let key = read_api_key();
    if needs_key && key.is_none() {
        return Ok(ai_err(
            provider,
            format!("{} selected but no API key is stored. Add one in Settings.", provider),
        ));
    }
    let base = base_url.unwrap_or(def_base);
    let body = json!({
        "model": model.unwrap_or(def_model),
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ],
    });
    let mut req = client()?
        .post(format!("{}/v1/chat/completions", base))
        .json(&body);
    if let Some(k) = key {
        req = req.bearer_auth(k);
    }
    let resp = req.send().map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("{} HTTP {}", provider, resp.status().as_u16()));
    }
    let data: Value = resp.json().map_err(|e| e.to_string())?;
    let text = data["choices"][0]["message"]["content"].as_str().unwrap_or("").to_string();
    Ok(AiResult { ok: true, text, used_provider: provider.into() })
}

fn chat_anthropic(model: Option<&str>, base_url: Option<&str>, system: &str, user: &str) -> Result<AiResult, String> {
    let key = match read_api_key() {
        Some(k) => k,
        None => {
            return Ok(ai_err(
                "anthropic",
                "Anthropic selected but no API key is stored. Add one in Settings.",
            ))
        }
    };
    let base = base_url.unwrap_or("https://api.anthropic.com");
    let body = json!({
        "model": model.unwrap_or("claude-3-5-haiku-latest"),
        "max_tokens": 1024,
        "system": system,
        "messages": [{"role": "user", "content": user}],
    });
    let resp = client()?
        .post(format!("{}/v1/messages", base))
        .header("x-api-key", key)
        .header("anthropic-version", "2023-06-01")
        .json(&body)
        .send()
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Anthropic HTTP {}", resp.status().as_u16()));
    }
    let data: Value = resp.json().map_err(|e| e.to_string())?;
    let text = data["content"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|c| c["text"].as_str())
                .collect::<Vec<_>>()
                .join("")
        })
        .unwrap_or_default();
    Ok(AiResult { ok: true, text, used_provider: "anthropic".into() })
}

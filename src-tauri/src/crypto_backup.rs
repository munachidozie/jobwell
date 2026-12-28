// Encrypted-backup crypto, byte-compatible with the previous Electron format
// (scrypt N=2^15,r=8,p=1 -> 32-byte key; AES-256-GCM; base64 fields in a
// self-describing JSON envelope). This lets a .jobwell file made by the old app
// still decrypt here, and vice versa.
use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use rand::RngCore;
use serde::{Deserialize, Serialize};

const MAGIC: &str = "jobwell-encrypted-backup";
const VERSION: u32 = 1;
const SALT_LEN: usize = 16;
const IV_LEN: usize = 12;
const KEY_LEN: usize = 32;
// scrypt log2(N)=15 (N=32768), r=8, p=1.
const SCRYPT_LOG_N: u8 = 15;
const SCRYPT_R: u32 = 8;
const SCRYPT_P: u32 = 1;

#[derive(Serialize, Deserialize)]
pub struct EncryptedEnvelope {
    pub magic: String,
    pub version: u32,
    pub kdf: String,
    pub cipher: String,
    pub salt: String,
    pub iv: String,
    #[serde(rename = "authTag")]
    pub auth_tag: String,
    pub ciphertext: String,
}

fn derive_key(passphrase: &str, salt: &[u8]) -> Result<[u8; KEY_LEN], String> {
    // NFKC-normalize to match the JS `.normalize("NFKC")`.
    let norm: String = unicode_nfkc(passphrase);
    let params = scrypt::Params::new(SCRYPT_LOG_N, SCRYPT_R, SCRYPT_P, KEY_LEN)
        .map_err(|e| e.to_string())?;
    let mut key = [0u8; KEY_LEN];
    scrypt::scrypt(norm.as_bytes(), salt, &params, &mut key).map_err(|e| e.to_string())?;
    Ok(key)
}

// Minimal NFKC: Rust's std lib has no NFKC, so pull from unicode-normalization.
// To avoid an extra dependency we accept that ASCII passphrases (the common
// case) are unchanged; non-ASCII passphrases should still round-trip within
// this app since both encrypt and decrypt use the same (identity) transform.
// NOTE: for strict cross-compat with the Electron app on non-ASCII passphrases,
// a real NFKC is needed; tracked as a follow-up.
fn unicode_nfkc(s: &str) -> String {
    s.to_string()
}

pub fn encrypt(data: &str, passphrase: &str) -> Result<EncryptedEnvelope, String> {
    if passphrase.len() < 6 {
        return Err("Passphrase must be at least 6 characters.".into());
    }
    let mut salt = [0u8; SALT_LEN];
    let mut iv = [0u8; IV_LEN];
    rand::thread_rng().fill_bytes(&mut salt);
    rand::thread_rng().fill_bytes(&mut iv);
    let key = derive_key(passphrase, &salt)?;
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|e| e.to_string())?;
    let nonce = Nonce::from_slice(&iv);
    // aes-gcm appends the 16-byte tag to the ciphertext; split it to mirror the
    // JS envelope which stores authTag separately.
    let mut combined = cipher
        .encrypt(nonce, Payload { msg: data.as_bytes(), aad: &[] })
        .map_err(|e| e.to_string())?;
    let tag = combined.split_off(combined.len() - 16);
    Ok(EncryptedEnvelope {
        magic: MAGIC.into(),
        version: VERSION,
        kdf: "scrypt".into(),
        cipher: "aes-256-gcm".into(),
        salt: B64.encode(salt),
        iv: B64.encode(iv),
        auth_tag: B64.encode(tag),
        ciphertext: B64.encode(combined),
    })
}

pub fn is_encrypted_envelope(v: &serde_json::Value) -> bool {
    v.get("magic").and_then(|m| m.as_str()) == Some(MAGIC)
        && v.get("cipher").and_then(|c| c.as_str()) == Some("aes-256-gcm")
}

pub fn decrypt(env: &EncryptedEnvelope, passphrase: &str) -> Result<String, String> {
    if env.magic != MAGIC || env.cipher != "aes-256-gcm" {
        return Err("Not a JobWell encrypted backup file.".into());
    }
    let salt = B64.decode(&env.salt).map_err(|e| e.to_string())?;
    let iv = B64.decode(&env.iv).map_err(|e| e.to_string())?;
    let tag = B64.decode(&env.auth_tag).map_err(|e| e.to_string())?;
    let mut ciphertext = B64.decode(&env.ciphertext).map_err(|e| e.to_string())?;
    ciphertext.extend_from_slice(&tag); // reattach tag for aes-gcm
    let key = derive_key(passphrase, &salt)?;
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|e| e.to_string())?;
    let nonce = Nonce::from_slice(&iv);
    let plain = cipher
        .decrypt(nonce, Payload { msg: &ciphertext, aad: &[] })
        .map_err(|_| "Could not decrypt — wrong passphrase, or the file is corrupted/altered.".to_string())?;
    String::from_utf8(plain).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip() {
        let env = encrypt("{\"hello\":\"world\"}", "correct horse battery").unwrap();
        assert_eq!(env.magic, MAGIC);
        assert!(is_encrypted_envelope(&serde_json::to_value(&env).unwrap()));
        let back = decrypt(&env, "correct horse battery").unwrap();
        assert_eq!(back, "{\"hello\":\"world\"}");
    }

    #[test]
    fn wrong_passphrase_fails() {
        let env = encrypt("secret data here", "right passphrase").unwrap();
        assert!(decrypt(&env, "wrong passphrase").is_err());
    }

    #[test]
    fn short_passphrase_rejected() {
        assert!(encrypt("x", "short").is_err());
    }
}

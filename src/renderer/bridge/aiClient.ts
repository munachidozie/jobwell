// Frontend AI client: thin wrappers over the Rust AI commands. The API key is
// stored in the OS vault by Rust and attached to requests inside Rust, so it
// never enters the webview. `chat` matches the ChatParams shape the ported
// JobService AI methods expect.
import { invoke } from "@tauri-apps/api/core";
import type { AiProvider, AiResult } from "@shared/types";

export function aiHasKey(): Promise<boolean> {
  return invoke<boolean>("ai_has_key");
}

export function aiStoreKey(key: string): Promise<void> {
  return invoke("ai_store_key", { key });
}

export function aiClearKey(): Promise<void> {
  return invoke("ai_clear_key");
}

export function chat(params: {
  provider: AiProvider;
  model: string | null;
  baseUrl: string | null;
  system: string;
  user: string;
}): Promise<AiResult> {
  return invoke<AiResult>("ai_chat", {
    provider: params.provider,
    model: params.model,
    baseUrl: params.baseUrl,
    system: params.system,
    user: params.user,
  });
}

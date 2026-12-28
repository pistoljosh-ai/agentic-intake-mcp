import { isSupabaseConfigured, type AppEnv } from "../env";
import { MemoryStorageAdapter } from "./memory";
import { SupabaseStorageAdapter } from "./supabase";
import type { StorageAdapter } from "./types";

let isolateMemory: MemoryStorageAdapter | undefined;

export function createStorageAdapter(env: AppEnv, fetchImpl: typeof fetch = fetch): StorageAdapter {
  if (isSupabaseConfigured(env)) {
    return new SupabaseStorageAdapter(
      env.SUPABASE_URL!.trim(),
      env.SUPABASE_SERVICE_ROLE_KEY!.trim(),
      fetchImpl,
    );
  }
  isolateMemory ??= new MemoryStorageAdapter();
  return isolateMemory;
}

export function resetIsolateMemoryForTests(): void {
  isolateMemory = undefined;
}

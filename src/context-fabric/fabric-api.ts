import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "@/lib/tauri";
import type {
  ContextSourceWithGrantLevel,
  FolderSourceRegistration,
  PermissionGrantRecord,
  PermissionGrantRequest,
  ReadinessMap,
} from "@/context-fabric/types";

export async function contextListSources(): Promise<ContextSourceWithGrantLevel[]> {
  ensureTauri("Context Fabric sources are available only inside the Tauri desktop runtime.");
  return invoke<ContextSourceWithGrantLevel[]>("context_list_sources");
}

export async function contextGetReadinessMap(): Promise<ReadinessMap> {
  ensureTauri("Context Fabric readiness is available only inside the Tauri desktop runtime.");
  return invoke<ReadinessMap>("context_get_readiness_map");
}

export async function contextDetectSources(): Promise<ReadinessMap> {
  ensureTauri("Context Fabric source detection is available only inside the Tauri desktop runtime.");
  return invoke<ReadinessMap>("context_detect_sources");
}

export async function contextGrantPermission(
  request: PermissionGrantRequest,
): Promise<PermissionGrantRecord> {
  ensureTauri("Context Fabric permission grants are available only inside the Tauri desktop runtime.");
  return invoke<PermissionGrantRecord>("context_grant_permission", { request });
}

export async function contextListGrants(sourceId: string): Promise<PermissionGrantRecord[]> {
  ensureTauri("Context Fabric permission grant history is available only inside the Tauri desktop runtime.");
  return invoke<PermissionGrantRecord[]>("context_list_grants", { sourceId });
}

export async function contextRevokePermission(grantId: string): Promise<PermissionGrantRecord> {
  ensureTauri("Context Fabric permission revocation is available only inside the Tauri desktop runtime.");
  return invoke<PermissionGrantRecord>("context_revoke_permission", { grantId });
}

export async function contextRegisterFolderSource(path: string): Promise<FolderSourceRegistration> {
  ensureTauri("Context Fabric folder registration is available only inside the Tauri desktop runtime.");
  return invoke<FolderSourceRegistration>("context_register_folder_source", { path });
}

function ensureTauri(message: string) {
  if (!isTauriRuntime()) {
    throw new Error(message);
  }
}

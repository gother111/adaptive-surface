export function isChatGptContextImportEnabled(
  env: Readonly<Record<string, unknown>> = import.meta.env,
): boolean {
  const value = env.VITE_CHATGPT_CONTEXT_IMPORT;
  if (typeof value === "undefined") return true;
  if (typeof value !== "string") return false;

  const normalized = value.trim().toLowerCase();
  return normalized === "true" || normalized === "1";
}

export const CHATGPT_CONTEXT_IMPORT_ENABLED = isChatGptContextImportEnabled();

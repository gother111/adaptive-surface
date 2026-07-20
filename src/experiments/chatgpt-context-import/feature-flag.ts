export function isChatGptContextImportEnabled(
  env: Readonly<Record<string, unknown>> = import.meta.env,
): boolean {
  const value = env.VITE_CHATGPT_CONTEXT_IMPORT;
  if (typeof value !== "string") {
    return false;
  }

  return value.trim().toLowerCase() === "true" || value.trim() === "1";
}

export const CHATGPT_CONTEXT_IMPORT_ENABLED = isChatGptContextImportEnabled();

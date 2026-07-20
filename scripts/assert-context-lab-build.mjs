const requiredEnvironment = {
  ADAPTIVE_SURFACE_CONTEXT_LAB_BUILD: "1",
  VITE_CHATGPT_CONTEXT_IMPORT: "1",
};

const missing = Object.entries(requiredEnvironment)
  .filter(([name, value]) => process.env[name] !== value)
  .map(([name]) => name);

if (missing.length > 0) {
  console.error(
    `Refusing to build Context Lab without its isolated build wrapper. Missing: ${missing.join(
      ", ",
    )}. Run \`npm run tauri:context-lab\`.`,
  );
  process.exit(1);
}

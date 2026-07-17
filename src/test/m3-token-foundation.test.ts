import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const stylesPath = resolve(repoRoot, "src/styles.css");
const m3TokensPath = resolve(repoRoot, "src/styles/m3-tokens.css");
const visualizationStylesPath = resolve(repoRoot, "src/visualizations/visualizations.css");
const visualizationToolboxStylesPath = resolve(
  repoRoot,
  "src/surfaces/visualization-toolbox/visualization-toolbox.css",
);

const requiredM3Roles = [
  "primary",
  "onPrimary",
  "primaryContainer",
  "onPrimaryContainer",
  "secondary",
  "onSecondary",
  "secondaryContainer",
  "onSecondaryContainer",
  "tertiary",
  "onTertiary",
  "tertiaryContainer",
  "onTertiaryContainer",
  "error",
  "onError",
  "errorContainer",
  "onErrorContainer",
  "surface",
  "surfaceDim",
  "surfaceBright",
  "surfaceContainerLowest",
  "surfaceContainerLow",
  "surfaceContainer",
  "surfaceContainerHigh",
  "surfaceContainerHighest",
  "onSurface",
  "onSurfaceVariant",
  "outline",
  "outlineVariant",
  "inverseSurface",
  "inverseOnSurface",
  "inversePrimary",
  "scrim",
  "shadow",
];

const semanticColorTokens = [
  "--canvas",
  "--canvas-subtle",
  "--surface-1",
  "--surface-2",
  "--surface-elevated",
  "--surface-selected",
  "--text-primary",
  "--text-secondary",
  "--text-tertiary",
  "--text-inverse",
  "--border-subtle",
  "--border-strong",
  "--focus-ring",
  "--accent",
  "--accent-hover",
  "--accent-pressed",
  "--success",
  "--warning",
  "--error",
  "--info",
  "--selection",
  "--scrim",
  "--background",
  "--foreground",
  "--card",
  "--card-foreground",
  "--popover",
  "--popover-foreground",
  "--primary",
  "--primary-foreground",
  "--secondary",
  "--secondary-foreground",
  "--muted",
  "--muted-foreground",
  "--accent-foreground",
  "--destructive",
  "--border",
  "--input",
  "--ring",
];

describe("M3 token foundation", () => {
  it("regenerates byte-identical token CSS", () => {
    const before = readFileSync(m3TokensPath, "utf8");

    execFileSync("node", ["scripts/generate-m3-tokens.mjs"], { cwd: repoRoot });
    const firstRun = readFileSync(m3TokensPath, "utf8");

    execFileSync("node", ["scripts/generate-m3-tokens.mjs"], { cwd: repoRoot });
    const secondRun = readFileSync(m3TokensPath, "utf8");

    expect(firstRun).toBe(before);
    expect(secondRun).toBe(firstRun);
  });

  it("emits the required M3 color roles for light and dark schemes", () => {
    const m3Css = readFileSync(m3TokensPath, "utf8");
    const lightTokens = parseCustomProperties(readRuleBlock(m3Css, ":root,\n.light"));
    const darkTokens = parseCustomProperties(readRuleBlock(m3Css, ".dark"));

    for (const role of requiredM3Roles) {
      const tokenName = `--m3-${toKebabCase(role)}`;
      expect(lightTokens[tokenName], `light ${tokenName}`).toMatch(/^#[0-9a-f]{6}$/);
      expect(darkTokens[tokenName], `dark ${tokenName}`).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it("keeps on-surface contrast above 4.5 in both schemes", () => {
    const m3Css = readFileSync(m3TokensPath, "utf8");
    const lightTokens = parseCustomProperties(readRuleBlock(m3Css, ":root,\n.light"));
    const darkTokens = parseCustomProperties(readRuleBlock(m3Css, ".dark"));

    expect(contrastRatio(lightTokens["--m3-on-surface"], lightTokens["--m3-surface"])).toBeGreaterThanOrEqual(
      4.5,
    );
    expect(contrastRatio(darkTokens["--m3-on-surface"], darkTokens["--m3-surface"])).toBeGreaterThanOrEqual(
      4.5,
    );
  });

  it("keeps Cosmic Glass text roles above 4.5 against the canvas", () => {
    const stylesCss = readFileSync(stylesPath, "utf8");
    const lightTokens = parseCustomProperties(readRuleBlock(stylesCss, ":root,\n.light"));
    const darkTokens = parseCustomProperties(readRuleBlock(stylesCss, "\n.dark {"));

    for (const textToken of ["--text-primary", "--text-secondary", "--text-tertiary"]) {
      expect(contrastRatio(lightTokens[textToken], lightTokens["--canvas"]), `light ${textToken}`).toBeGreaterThanOrEqual(
        4.5,
      );
      expect(contrastRatio(darkTokens[textToken], darkTokens["--canvas"]), `dark ${textToken}`).toBeGreaterThanOrEqual(
        4.5,
      );
    }
  });

  it("keeps visualization text on accessible text roles instead of decorative mark colors", () => {
    const stylesCss = readFileSync(stylesPath, "utf8");
    const m3Css = readFileSync(m3TokensPath, "utf8");
    const visualizationCss = readFileSync(visualizationStylesPath, "utf8");
    const toolboxCss = readFileSync(visualizationToolboxStylesPath, "utf8");
    const lightTokens = parseCustomProperties(readRuleBlock(stylesCss, ":root,\n.light"));
    const darkTokens = parseCustomProperties(readRuleBlock(stylesCss, "\n.dark {"));
    const m3LightTokens = parseCustomProperties(readRuleBlock(m3Css, ":root,\n.light"));
    const m3DarkTokens = parseCustomProperties(readRuleBlock(m3Css, ".dark"));

    expect(contrastRatio(m3LightTokens["--m3-primary"], lightTokens["--canvas"])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(m3DarkTokens["--m3-primary"], darkTokens["--canvas"])).toBeGreaterThanOrEqual(4.5);
    expect(visualizationCss).toContain("--viz-accent-text: var(--accent);");
    expect(visualizationCss).toMatch(/\.viz-reference-label\s*{\s*fill: var\(--viz-chart-label-strong\);/);
    expect(toolboxCss).toMatch(/\.visualization-toolbox-eyebrow[\s\S]*?color: var\(--viz-accent-text\);/);
  });

  it("maps semantic color tokens to M3 roles or declared Cosmic Glass colors", () => {
    const stylesCss = readFileSync(stylesPath, "utf8");
    const m3Css = readFileSync(m3TokensPath, "utf8");
    const m3LightTokens = parseCustomProperties(readRuleBlock(m3Css, ":root,\n.light"));
    const m3DarkTokens = parseCustomProperties(readRuleBlock(m3Css, ".dark"));
    const m3ColorTokenNames = new Set([...Object.keys(m3LightTokens), ...Object.keys(m3DarkTokens)]);
    const rootLightTokens = parseCustomProperties(readRuleBlock(stylesCss, ":root,\n.light"));
    const darkTokens = parseCustomProperties(readRuleBlock(stylesCss, "\n.dark {"));
    const rootTokens = parseCustomProperties(readRuleBlock(stylesCss, ":root {"));
    const themeTokens = parseCustomProperties(readRuleBlock(stylesCss, "@theme inline"));

    const lightVariables = { ...m3LightTokens, ...themeTokens, ...rootLightTokens, ...rootTokens };
    const darkVariables = { ...m3DarkTokens, ...themeTokens, ...rootLightTokens, ...darkTokens, ...rootTokens };

    for (const token of semanticColorTokens) {
      const lightLeaves = resolveLeafTokens(token, lightVariables);
      const darkLeaves = resolveLeafTokens(token, darkVariables);

      expect(lightLeaves.length, `light ${token}`).toBeGreaterThan(0);
      expect(darkLeaves.length, `dark ${token}`).toBeGreaterThan(0);
      expect(
        lightLeaves.every((leaf) => isDeclaredColorLeaf(leaf, lightVariables, m3ColorTokenNames)),
        `light ${token}`,
      ).toBe(true);
      expect(
        darkLeaves.every((leaf) => isDeclaredColorLeaf(leaf, darkVariables, m3ColorTokenNames)),
        `dark ${token}`,
      ).toBe(true);
    }
  });

  it("does not leave orphan CSS variable references in the token files", () => {
    const css = `${readFileSync(stylesPath, "utf8")}\n${readFileSync(m3TokensPath, "utf8")}`;
    const definedTokens = new Set([...css.matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)].map((match) => match[1]));
    const referencedTokens = [...css.matchAll(/var\((--[a-zA-Z0-9_-]+)/g)].map((match) => match[1]);
    const missingTokens = [...new Set(referencedTokens.filter((token) => !definedTokens.has(token)))];

    expect(missingTokens).toEqual([]);
  });
});

function readRuleBlock(css: string, selector: string) {
  const selectorIndex = css.indexOf(selector);
  if (selectorIndex < 0) throw new Error(`Missing selector: ${selector}`);

  const openBraceIndex = css.indexOf("{", selectorIndex);
  if (openBraceIndex < 0) throw new Error(`Missing opening brace for selector: ${selector}`);

  let depth = 0;
  for (let index = openBraceIndex; index < css.length; index += 1) {
    const character = css[index];
    if (character === "{") depth += 1;
    if (character === "}") depth -= 1;
    if (depth === 0) return css.slice(openBraceIndex + 1, index);
  }

  throw new Error(`Missing closing brace for selector: ${selector}`);
}

function parseCustomProperties(css: string) {
  const properties: Record<string, string> = {};
  const propertyPattern = /(--[a-zA-Z0-9_-]+)\s*:\s*([^;]+);/g;

  for (const match of css.matchAll(propertyPattern)) {
    properties[match[1]] = match[2].trim();
  }

  return properties;
}

function resolveLeafTokens(token: string, variables: Record<string, string>, visited = new Set<string>()): string[] {
  if (visited.has(token)) return [];
  visited.add(token);

  const value = variables[token];
  if (!value) return [];

  const references = [...value.matchAll(/var\((--[a-zA-Z0-9_-]+)/g)].map((match) => match[1]);
  if (references.length === 0) return [token];

  return references.flatMap((reference) => resolveLeafTokens(reference, variables, new Set(visited)));
}

function isDeclaredColorLeaf(token: string, variables: Record<string, string>, m3ColorTokenNames: Set<string>) {
  if (m3ColorTokenNames.has(token)) return true;

  const value = variables[token];
  return /^(#[0-9a-f]{3,8}|(?:rgb|rgba|hsl|hsla|oklch|oklab|color-mix)\()/i.test(value ?? "");
}

function toKebabCase(roleName: string) {
  return roleName.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

function contrastRatio(foregroundHex: string, backgroundHex: string) {
  const foreground = relativeLuminance(hexToRgb(foregroundHex));
  const background = relativeLuminance(hexToRgb(backgroundHex));
  const lighter = Math.max(foreground, background);
  const darker = Math.min(foreground, background);

  return (lighter + 0.05) / (darker + 0.05);
}

function hexToRgb(hex: string): [number, number, number] {
  const normalized = hex.replace("#", "");
  return [
    Number.parseInt(normalized.slice(0, 2), 16),
    Number.parseInt(normalized.slice(2, 4), 16),
    Number.parseInt(normalized.slice(4, 6), 16),
  ];
}

function relativeLuminance([red, green, blue]: [number, number, number]) {
  const [r, g, b] = [red, green, blue].map((channel) => {
    const srgb = channel / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });

  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

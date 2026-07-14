import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("Settings local-file preview opt-in", () => {
  it("keeps the local preview behind the explicit refresh control", () => {
    const source = readFileSync(
      path.join(process.cwd(), "src/surfaces/settings/SettingsSurface.tsx"),
      "utf8",
    );
    const mountEffect = source.slice(
      source.indexOf("useEffect(() => {"),
      source.indexOf("useEffect(() => {", source.indexOf("useEffect(() => {") + 1),
    );

    expect(mountEffect).not.toContain("refreshLocalPreview()");
    expect(source).toContain("onClick={() => void refreshLocalPreview()}");
  });

  it("binds Apple preview commits to the store request token", () => {
    const source = readFileSync(
      path.join(process.cwd(), "src/surfaces/settings/SettingsSurface.tsx"),
      "utf8",
    );

    expect(source).toContain("const requestToken = beginAppleContextRequest()");
    expect(source).toContain("loadApplePreviewForSettings(requestToken");
    expect(source).toContain("isCurrent: isAppleContextRequestCurrent");
    expect(source).toContain("commit: setAppleContextBundle");
  });
});

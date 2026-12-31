/**
 * Lane-filter internal tests (RS-W00) — the `--lang` gate plumbing only.
 * The contract under test: a lane selects exactly its own targets, a lane
 * without targets fails closed, malformed flags are rejected — never ignored
 * (the RS-W00 RED proof: before this gate `--lang rs` was silently ignored
 * and the cs targets verified, a verification masquerade).
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { validateManifest } from "../src/manifest.js";
import { loadManifest, parseLangArg } from "../src/shared.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const csTarget = {
  source: "src/ext-json.ts",
  referenceRepo: "core",
  targetNamespace: "PrimeBrick.Core",
  targetFile: "src/PrimeBrick.Core/Generated/ExtJson.cs",
  targetRepo: "core-cs",
};
const rsTarget = {
  lang: "rs",
  source: "src/ext-json.ts",
  referenceRepo: "core",
  targetNamespace: "primebrick_core",
  targetFile: "src/generated/ext_json.rs",
  targetRepo: "core-rs",
};
const goTarget = {
  lang: "go",
  source: "src/ext-json.ts",
  referenceRepo: "core",
  targetNamespace: "generated",
  targetFile: "internal/generated/extjson.go",
  targetRepo: "core-go",
};

const withManifest = (targets: unknown[], fn: (root: string) => void) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lang-filter-"));
  fs.writeFileSync(path.join(root, "conversion-manifest.json"), JSON.stringify({ schemaVersion: 1, targets }));
  try {
    fn(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
};

describe("parseLangArg — the CLI gate", () => {
  test("no arguments means cs — byte-identical backward compatibility", () => {
    const r = parseLangArg([]);
    assert.deepEqual(r, { ok: true, lang: "cs" });
  });

  test("--lang cs, --lang rs and --lang go parse in both spellings", () => {
    assert.deepEqual(parseLangArg(["--lang", "cs"]), { ok: true, lang: "cs" });
    assert.deepEqual(parseLangArg(["--lang", "rs"]), { ok: true, lang: "rs" });
    assert.deepEqual(parseLangArg(["--lang", "go"]), { ok: true, lang: "go" });
    assert.deepEqual(parseLangArg(["--lang=rs"]), { ok: true, lang: "rs" });
    assert.deepEqual(parseLangArg(["--lang=cs"]), { ok: true, lang: "cs" });
    assert.deepEqual(parseLangArg(["--lang=go"]), { ok: true, lang: "go" });
  });

  test("an unknown language value is rejected fail-closed", () => {
    const r = parseLangArg(["--lang", "python"]);
    assert.equal(r.ok, false);
    if (!r.ok) assert.ok(r.error.includes('"cs"') && r.error.includes('"rs"') && r.error.includes('"go"'));
  });

  test("unknown flags are rejected — never silently ignored", () => {
    const r = parseLangArg(["--lanes", "rs"]);
    assert.equal(r.ok, false);
    if (!r.ok) assert.ok(r.error.includes("unrecognized arguments"));
  });

  test("extra positional arguments are rejected", () => {
    const r = parseLangArg(["--lang", "rs", "extra"]);
    assert.equal(r.ok, false);
  });
});

describe("manifest validation — the lang field", () => {
  test("accepts targets without lang (backward-compatible cs default)", () => {
    assert.equal(validateManifest({ schemaVersion: 1, targets: [csTarget] }).ok, true);
  });

  test("accepts lang cs, lang rs and lang go explicitly", () => {
    assert.equal(validateManifest({ schemaVersion: 1, targets: [{ ...csTarget, lang: "cs" }] }).ok, true);
    assert.equal(validateManifest({ schemaVersion: 1, targets: [rsTarget] }).ok, true);
    assert.equal(validateManifest({ schemaVersion: 1, targets: [goTarget] }).ok, true);
  });

  test("rejects unknown lang values — exactness, never tolerance", () => {
    const v = validateManifest({ schemaVersion: 1, targets: [{ ...csTarget, lang: "python" }] });
    assert.equal(v.ok, false);
    if (!v.ok) assert.ok(v.errors.join().includes("targets[0].lang"));
  });
});

describe("loadManifest — lane filtering", () => {
  test("cs lane selects cs-declared and langless targets, never rs ones", () => {
    withManifest([csTarget, rsTarget], (root) => {
      const load = loadManifest(root, "cs");
      assert.equal(load.state, "loaded");
      if (load.state === "loaded") {
        assert.equal(load.manifest.targets.length, 1);
        assert.equal(load.manifest.targets[0]?.targetRepo, "core-cs");
      }
    });
  });

  test("rs lane selects only rs-declared targets", () => {
    withManifest([csTarget, rsTarget], (root) => {
      const load = loadManifest(root, "rs");
      assert.equal(load.state, "loaded");
      if (load.state === "loaded") {
        assert.equal(load.manifest.targets.length, 1);
        assert.equal(load.manifest.targets[0]?.targetRepo, "core-rs");
      }
    });
  });

  test("go lane selects only go-declared targets", () => {
    withManifest([csTarget, rsTarget, goTarget], (root) => {
      const load = loadManifest(root, "go");
      assert.equal(load.state, "loaded");
      if (load.state === "loaded") {
        assert.equal(load.manifest.targets.length, 1);
        assert.equal(load.manifest.targets[0]?.targetRepo, "core-go");
      }
      // and the sibling lanes never see the go target
      const csLoad = loadManifest(root, "cs");
      if (csLoad.state === "loaded") assert.equal(csLoad.manifest.targets.length, 1);
      const rsLoad = loadManifest(root, "rs");
      if (rsLoad.state === "loaded") assert.equal(rsLoad.manifest.targets.length, 1);
    });
  });

  test("a lane with zero declared targets fails closed as no-targets", () => {
    withManifest([csTarget], (root) => {
      assert.equal(loadManifest(root, "rs").state, "no-targets");
    });
  });

  test("the current committed manifest carries the rs targets — ext-json plus the RS-W03 crypto surface", () => {
    // process.cwd() is the converter repo when tests run through `bun test`
    // from the repo root — the only supported invocation.
    // RS-W00 pinned zero rs targets (the fail-closed world); RS-W02 landed
    // the first one; RS-W03 extends the lane to the fabric-crypto surface —
    // the assertion tracks the lane growth explicitly, never loosely.
    const load = loadManifest(process.cwd(), "rs");
    assert.equal(load.state, "loaded");
    if (load.state === "loaded") {
      assert.deepEqual(
        load.manifest.targets.map((t) => t.source),
        ["src/ext-json.ts", "src/nats/message-envelope.ts", "src/nats/message-key-provider.ts"],
      );
      for (const t of load.manifest.targets) assert.equal(t.targetRepo, "core-rs");
    }
    const csLoad = loadManifest(process.cwd(), "cs");
    assert.equal(csLoad.state, "loaded");
  });

  test("the current committed manifest carries the go targets (GO-W03 ext-json + GO-W04 fabric-crypto)", () => {
    const load = loadManifest(process.cwd(), "go");
    assert.equal(load.state, "loaded");
    if (load.state === "loaded") {
      assert.deepEqual(
        load.manifest.targets.map((t) => t.source),
        ["src/ext-json.ts", "src/nats/message-envelope.ts", "src/nats/message-key-provider.ts"],
      );
      for (const t of load.manifest.targets) assert.equal(t.targetRepo, "core-go");
      const t = load.manifest.targets[0];
      assert.equal(t?.targetFile, "internal/generated/extjson.go");
      assert.equal(t?.supportOwner, true);
      // the crypto targets are never support owners — the value model
      // template weaves exactly once, into the ext-json artifact.
      for (const c of load.manifest.targets.slice(1)) assert.equal(c.supportOwner, undefined);
    }
  });
});

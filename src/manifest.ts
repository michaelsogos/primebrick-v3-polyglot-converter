/**
 * Conversion manifest — the declarative input of the pipeline
 * (arch-polyglot-csharp-microservices.md §6.2). Each target maps one TypeScript
 * source module of the reference implementation to its generated C# placement.
 * Zero dependencies by design: validation is hand-rolled exact, never a library
 * — this tool IS the supply chain gate, it cannot outsource its own contract.
 */

export interface ConversionTarget {
  /**
   * Target language lane — "cs" (default when absent, backward-compatible
   * with every pre-existing target) or "rs" (arch-polyglot-rust-microservices.md
   * §10.2). The `--lang` CLI filter selects exactly one lane per run; mixed
   * emission in one run is impossible by construction.
   */
  readonly lang?: "cs" | "rs" | "go";
  /** Repo-relative TS source path in the reference implementation, e.g. "src/ext-json.ts". */
  readonly source: string;
  /** Reference repo key, e.g. "core" — resolution against sibling checkouts. */
  readonly referenceRepo: string;
  /** Target C# namespace, e.g. "PrimeBrick.Core.ExtJson". */
  readonly targetNamespace: string;
  /** Repo-relative generated output path in the C# repo, e.g. "src/PrimeBrick.Core/Generated/ExtJson.cs". */
  readonly targetFile: string;
  /** Target C# repo key, e.g. "core-cs". */
  readonly targetRepo: string;
  /** Member-type mapping semantics for carriers: "wire" (default — number maps
   *  double, the exact TS mirror) vs "internal" (dal machinery — number narrows
   *  to int per the T2 internal precedent). */
  readonly memberSemantics?: "wire" | "internal";
  /** CS-W68 wave-2j — per-target integer-domain ratification. The internal
   *  memberSemantics bundle carries numeric narrowing together with the wire
   *  member mapping, but measured wire-facing modules (repository: every
   *  number signature position mirrors int — page/recordsPerPage/count/
   *  affected) are integer-domain in their INTERNAL machinery while staying
   *  wire-shaped at the boundary. The flag enables exactly the numeric-kind
   *  bookkeeping and the int-narrowing at number-typed parameter positions,
   *  nothing else — the member mapper stays the wire one. */
  readonly numericNarrowing?: boolean;
  /**
   * Exported-symbol placement map (§6.4: extJsonParse → ExtJson.Parse only when
   * the manifest declares it). Key: TS exported symbol name; value: the C#
   * member placement in dotted PascalCase (ClassName.MethodName) relative to
   * targetNamespace. Symbols absent here are unresolved by contract.
   */
  readonly symbols?: Readonly<Record<string, string>>;
  /**
   * Declared exclusions — exported symbols intentionally NOT converted in
   * this target, each with its justification (e.g. runtime machinery whose
   * conformance surface is a different inventory row). Exclusions are honest
   * coverage entries — never silent drops: a symbol in neither symbols nor
   * exclusions is unresolved by contract.
   */
  readonly exclusions?: Readonly<Record<string, string>>;
  /**
   * Shared-support ownership — the scan-driven support types (ExtJsonObject,
   * ExtJsonException, engine helpers, IntBox) are the conversion-unit
   * support of the ext-json target specifically: consuming modules reference
   * them cross-assembly through the fully-qualified global:: prefix, never
   * re-emit them. Exactly one target owns them; consumers never do. Without
   * this gate the scan duplicated ExtJsonObject into sdk-cs — the ambiguity
   * compile error CS0104 was the honest signal (CS-W02 MG1 empirical).
   */
  /**
   * Rust-lane module preamble — the `//!` module documentation lines and the
   * `use` block, in emission order, exactly as they appear between the banner
   * and the support/weave sections. Rust module heads carry semantic porting
   * notes and admission-pinned crate bindings that no mechanical derivation
   * can invent — they are declared data, owned by the manifest, mirrored by
   * construction. cs targets never carry it (the cs head is derived).
   */
  readonly preamble?: readonly string[];
  readonly supportOwner?: boolean;
  readonly assemblySupportOwner?: boolean;
  /** per-assembly OrderedSet ownership — within one targetRepo exactly one
   *  target emits the type; consumers in the same assembly reference it.
   *  Same ownership doctrine as the shared support (CS-W02 MG1), scoped to
   *  the module-local ordered-set (CS-W03: the second consumer arrived). */
  readonly orderedSetOwner?: boolean;
  /** frames owned by another target in the same assembly — never re-emit
   *  even when scan-referenced (cross-target frame ownership, batch-12:
   *  EntitySchemaMeta is schema-domain's, entity-decorators consumes). */
  readonly frameExclusions?: readonly string[];
  /** Native-shell boundary (round-15 wave-G inc-6c) — the module is
   *  engine-bound BY PHYSICS (node:crypto fluent stateful surfaces, never
   *  convertible): it is NOT a conversion target and produces no output
   *  file. Its `symbols` entries still register in the cross-module
   *  resolution table — consumers reference the hand-written native shell
   *  placement verbatim (class separation D-CS6: shells thin, never
   *  business logic). Coverage counts every declared symbol shell-native,
   *  never silent: the bounded table is the manifest declaration itself. */
  readonly nativeShell?: boolean;
}

export interface ConversionManifest {
  readonly schemaVersion: 1;
  readonly targets: readonly ConversionTarget[];
}

export type ManifestValidation =
  | { readonly ok: true; readonly manifest: ConversionManifest }
  | { readonly ok: false; readonly errors: readonly string[] };

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Hand-rolled exact validation — unknown fields are violations, never ignored. */
export function validateManifest(raw: unknown): ManifestValidation {
  const errors: string[] = [];
  if (!isRecord(raw)) return { ok: false, errors: ["manifest root must be an object"] };
  const allowedRoot = new Set(["schemaVersion", "targets"]);
  for (const k of Object.keys(raw)) {
    if (!allowedRoot.has(k)) errors.push(`unknown root field '${k}'`);
  }
  if (raw["schemaVersion"] !== 1) errors.push("schemaVersion must be exactly 1");
  if (!Array.isArray(raw["targets"])) {
    errors.push("targets must be an array");
    return { ok: false, errors };
  }
  const allowedTarget = new Set(["lang", "source", "referenceRepo", "targetNamespace", "targetFile", "targetRepo", "symbols", "exclusions", "supportOwner", "orderedSetOwner", "assemblySupportOwner", "memberSemantics", "numericNarrowing", "frameExclusions", "preamble", "nativeShell"]);
  (raw["targets"] as unknown[]).forEach((t, i) => {
    if (!isRecord(t)) {
      errors.push(`targets[${i}] must be an object`);
      return;
    }
    for (const k of Object.keys(t)) {
      if (!allowedTarget.has(k)) errors.push(`targets[${i}] unknown field '${k}'`);
    }
    for (const f of ["source", "referenceRepo", "targetNamespace", "targetFile", "targetRepo"]) {
      if (typeof t[f] !== "string" || (t[f] as string).length === 0)
        errors.push(`targets[${i}].${f} must be a non-empty string`);
    }
    if (t["lang"] !== undefined && t["lang"] !== "cs" && t["lang"] !== "rs" && t["lang"] !== "go")
      errors.push(`targets[${i}].lang must be exactly "cs", "rs" or "go"`);
    if (t["symbols"] !== undefined) {
      if (!isRecord(t["symbols"])) {
        errors.push(`targets[${i}].symbols must be an object mapping symbol → placement`);
      } else {
        // lane-shaped placement validation: cs placements are container-qualified
        // (classes are mandatory containers — ClassName.MemberName dotted
        // PascalCase); rust placements are free-standing snake_case item names —
        // the file IS the namespace, no container exists to qualify (rs-emit.ts
        // header documents the fragment granularity doctrine).
        const lane = t["lang"] ?? "cs";
        for (const [sk, sv] of Object.entries(t["symbols"] as Record<string, unknown>)) {
          if (lane === "go") {
            // go placements are free-standing item names — the file IS the
            // package scope, no container exists to qualify (same topology as
            // rust). Go exported identifiers are PascalCase exactly: no
            // snake_case functions, no UPPER_SNAKE consts in the exported
            // surface. camelCase (lowercase-first) is admitted because the
            // reference visibility structure is structure, never decoration:
            // a module-internal TS symbol (never exported — e.g.
            // decryptRawPlaintext) mirrors as a package-private go item,
            // exactly like the rs lane emits it without `pub` (GO-W04).
            if (typeof sv !== "string" || !/^([A-Z][A-Za-z0-9]*|[a-z][A-Za-z0-9]*)$/.test(sv as string))
              errors.push(`targets[${i}].symbols['${sk}'] must be a go item name (PascalCase exported, camelCase for reference-internal symbols)`);
          } else if (lane === "rs") {
            if (typeof sv !== "string" || !/^([a-z][a-z0-9_]*|[A-Z][A-Za-z0-9]*|[A-Z][A-Z0-9_]*)$/.test(sv as string))
              errors.push(`targets[${i}].symbols['${sk}'] must be a rust item name (snake_case fn, PascalCase type or UPPER_SNAKE const)`);
          } else {
            // round-15 W-E — the bare-PascalCase form is the TYPE placement:
            // namespace-level converted types (the error-class family —
            // ValidationError et al. emit as namespace-level classes, never
            // static-class members) carry no member segment. The dotted form
            // stays the member-placement exactness. Both forms strict.
            if (typeof sv !== "string" || !/^[A-Z][A-Za-z0-9]*(\.[A-Z][A-Za-z0-9]*)*$/.test(sv as string))
              errors.push(`targets[${i}].symbols['${sk}'] must be PascalCase — bare TypeName or dotted ClassName.MemberName`);
          }
        }
      }
    }
  });
  (raw["targets"] as unknown[]).forEach((t, i) => {
    if (!isRecord(t)) return;
    if (t["preamble"] !== undefined) {
      if ((t["lang"] ?? "cs") !== "rs" && (t["lang"] ?? "cs") !== "go") {
        errors.push(`targets[${i}].preamble is fragment-lane data (rs/go) — a cs target never carries it`);
      } else if (!Array.isArray(t["preamble"]) || !(t["preamble"] as unknown[]).every((x) => typeof x === "string")) {
        errors.push(`targets[${i}].preamble must be an array of strings`);
      }
    }
  });
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, manifest: raw as unknown as ConversionManifest };
}

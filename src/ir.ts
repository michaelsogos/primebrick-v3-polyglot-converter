/**
 * IR — the initial intermediate representation model (§6.2/§6.3).
 * v0 skeleton scope: the shape exists and the minimal parser fills it;
 * the conversion mapping itself lands slice-per-slice starting CS-W01.
 * Anything the skeleton cannot represent is `unsupported` — never dropped silently.
 */

export interface IrModule {
  readonly sourcePath: string;
  readonly functions: readonly IrFunction[];
  readonly interfaces: readonly IrInterface[];
  readonly unsupported: readonly IrUnsupported[];
}

export interface IrFunction {
  readonly kind: "function";
  readonly name: string;
  readonly exported: boolean;
  readonly parameters: readonly IrParameter[];
  readonly returnTypeText: string;
  readonly bodyText: string;
}

export interface IrParameter {
  readonly name: string;
  readonly typeText: string;
  readonly optional: boolean;
}

export interface IrInterface {
  readonly kind: "interface";
  readonly name: string;
  readonly exported: boolean;
  readonly properties: readonly IrProperty[];
}

export interface IrProperty {
  readonly name: string;
  readonly typeText: string;
  readonly optional: boolean;
  readonly readonly: boolean;
}

/** Anything present in the source the v0 IR does not model yet — preserved, counted, never silent. */
export interface IrUnsupported {
  readonly kind: string;
  readonly name: string;
}

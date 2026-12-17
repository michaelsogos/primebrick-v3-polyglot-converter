/**
 * support-emit — deterministic emission of the conversion support types.
 * These types are pipeline-owned artifacts of the ratified T2 idioms (the
 * value model decision, the mutation-box idiom, the engine-materialization
 * idiom): they are regenerated verbatim every time, never hand-edited —
 * a design change happens HERE in the pipeline, so drift is impossible.
 */
import type { InterfaceDeclaration } from "ts-morph";

/** the ordered object node — the ratified value-model type (public API). */
export const EXT_JSON_OBJECT_TYPE = `/// <summary>
/// Ordered object node of the ext-json dynamic wire tree. Insertion order
/// is contractual (the wire order); setting an existing key updates in
/// place, a new key appends — the JavaScript object mutation semantics the
/// reference implementation mirrors. Never rely on undocumented
/// Dictionary ordering: this type carries ordering explicitly.
/// </summary>
public sealed class ExtJsonObject : global::System.Collections.Generic.IEnumerable<global::System.Collections.Generic.KeyValuePair<string, object?>>
{
    private readonly global::System.Collections.Generic.List<global::System.Collections.Generic.KeyValuePair<string, object?>> entries = new();
    private readonly global::System.Collections.Generic.Dictionary<string, int> positions = new(global::System.StringComparer.Ordinal);

    /// <summary>Number of keys in insertion order.</summary>
    public int Count => entries.Count;

    /// <summary>Gets or sets a value by key — upsert semantics mirroring the reference mutation model.</summary>
    public object? this[string key]
    {
        get => entries[positions[key]].Value;
        set
        {
            if (positions.TryGetValue(key, out var pos))
            {
                entries[pos] = new global::System.Collections.Generic.KeyValuePair<string, object?>(key, value);
            }
            else
            {
                positions[key] = entries.Count;
                entries.Add(new global::System.Collections.Generic.KeyValuePair<string, object?>(key, value));
            }
        }
    }

    /// <summary>Keys in insertion order — a snapshot copy, so value mutation during enumeration is always safe.</summary>
    public global::System.Collections.Generic.IReadOnlyList<string> Keys
    {
        get
        {
            var keys = new string[entries.Count];
            for (var i = 0; i < entries.Count; i++) keys[i] = entries[i].Key;
            return keys;
        }
    }

    /// <summary>
    /// Missing-key-tolerant read — the conversion of TS dynamic-property
    /// reads (rec.type yields undefined when absent, never throws). The
    /// undefined/null distinction collapses here: the reference only ever
    /// type-tests those reads, and both fail every type test identically.
    /// </summary>
    public object? GetOrNull(string key) => positions.TryGetValue(key, out var pos) ? entries[pos].Value : null;

    /// <summary>Adds or updates a key — the reference upsert semantics.</summary>
    public void Add(string key, object? value) => this[key] = value;

    /// <summary>Key membership test.</summary>
    public bool ContainsKey(string key) => positions.ContainsKey(key);

    /// <summary>Enumerates key-value pairs in insertion order.</summary>
    public global::System.Collections.Generic.IEnumerator<global::System.Collections.Generic.KeyValuePair<string, object?>> GetEnumerator() => entries.GetEnumerator();

    global::System.Collections.IEnumerator global::System.Collections.IEnumerable.GetEnumerator() => entries.GetEnumerator();
}
`;

/** the contract exception — public, idiomatic, byte-exact marker messages. */
export const EXT_JSON_EXCEPTION_TYPE = `/// <summary>
/// The ext-json contract violation exception. Messages carry the
/// byte-exact contractual marker text (ext-json: … @position) produced by
/// the converted validator — the wire contract compares from that marker.
/// </summary>
public class ExtJsonException : global::System.FormatException
{
    /// <summary>Creates the exception with its contractual message.</summary>
    public ExtJsonException(string message) : base(message) { }
}
`;

/** engine helpers — the native materialization idiom support (private). */
export const ENGINE_HELPERS = `    private static object? __MaterializeNative(string text)
    {
        return __Project(global::System.Text.Json.Nodes.JsonNode.Parse(text));
    }

    private static object? __Project(global::System.Text.Json.Nodes.JsonNode? node)
    {
        if (node is null) return null;
        if (node is global::System.Text.Json.Nodes.JsonObject obj)
        {
            var result = new ExtJsonObject();
            foreach (var kv in obj) result.Add(kv.Key, __Project(kv.Value));
            return result;
        }
        if (node is global::System.Text.Json.Nodes.JsonArray arr)
        {
            var list = new global::System.Collections.Generic.List<object?>(arr.Count);
            foreach (var item in arr) list.Add(__Project(item));
            return list;
        }
        if (node is global::System.Text.Json.Nodes.JsonValue val)
        {
            if (val.TryGetValue<string>(out var s)) return s;
            if (val.TryGetValue<bool>(out var b)) return b;
            if (val.TryGetValue<double>(out var d)) return d;
        }
        return null;
    }

    private static bool __IsSafeInteger(object? v)
    {
        return v is double d && double.IsInteger(d) && global::System.Math.Abs(d) <= 9007199254740991d;
    }
`;

/** the mutation-box idiom support — { i: number } counters (private). */
export const INT_BOX_TYPE = `    private sealed class IntBox
    {
        public int I;
    }
`;

/**
 * module-internal interface → mutable state class conversion. Declared
 * idiom: interfaces whose instances are MUTATED in the reference convert to
 * private sealed classes with public fields; string-literal unions convert
 * to string (the state values never cross the API boundary — isomorphism
 * over an enum translation layer, ledgered decision). Optional members are
 * nullable.
 */
export function convertInterfaceToClass(iface: InterfaceDeclaration): string {
  const lines: string[] = [];
  lines.push(`    private sealed class ${iface.getName()}\n    {\n`);
  for (const prop of iface.getProperties()) {
    const name = prop.getName();
    const fieldName = name[0]!.toUpperCase() + name.slice(1);
    const typeText = prop.getTypeNode()?.getText() ?? "unknown";
    const optional = prop.hasQuestionToken();
    lines.push(`        public ${mapInterfaceMemberType(typeText, optional)} ${fieldName}${fieldName === "St" || typeText.includes("|") ? " = \"\";" : ";"}\n`);
  }
  lines.push(`    }\n`);
  return lines.join("");
}

function mapInterfaceMemberType(typeText: string, optional: boolean): string {
  const t = typeText.trim();
  // string-literal unions → string (declared idiom — see module doc).
  if (/^"[^"]*"(\s*\|\s*"[^"]*")+$/.test(t)) return "string";
  switch (t) {
    case "boolean": return "bool";
    case "string": return optional ? "string?" : "string";
    case "number": return "int"; // T2-numeric-narrowing — internal machinery
    case "Set<string>": return "global::System.Collections.Generic.HashSet<string>" + (optional ? "?" : "");
    default: return "object?" ;
  }
}

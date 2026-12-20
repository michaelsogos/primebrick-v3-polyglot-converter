/**
 * Probe-exact normalized shape keys for the mega-frame registry (batch-9).
 * Single definition shared by the wire/internal type tables — the keys are
 * long because the shapes are big; they are mechanical, never heuristics.
 * Normalized form: whitespace-collapsed, `| undefined` noise stripped,
 * trailing semicolon before brace stripped — identical whether the origin is
 * a source annotation or the checker structural print.
 */
/** EntityPersistenceMeta["columns"] value shape — the per-column meta frame. */
export const COLUMN_META_SHAPE =
  '{ propertyKey: string; sqlName: string; isKey: boolean; isUnique: boolean; uniques?: { name: string; order: number }[]; nullable?: boolean; nullableAuthored?: boolean; pgType?: string; jsType?: JsType; defaultSql?: string; length?: number; precision?: number; scale?: number; inferredPgType: string; usePostgresIdentity: boolean; isAuditable?: boolean; auditableType?: AuditableFieldType; isDeletable?: boolean; deletableType?: DeletableFieldType; isSynchronizable?: boolean; synchronizableType?: SynchronizableFieldType; isClone?: boolean; cloneType?: CloneFieldType; refEntity?: string; seqBound?: SequenceBound; ianaOf?: string; reasonOf?: string; writeMode?: "once" | "only"; fieldSecured?: boolean; securedHot?: boolean; personalData?: boolean; ownershipEdge?: string; castInJoin?: string; isPartition?: boolean; partitionOpts?: PartitionOptions; isRetention?: boolean; retentionOpts?: { duration: string } }';

import { and, eq, is, isNull, or, sql } from "drizzle-orm";
import { getTableConfig, SQLiteBigInt, SQLiteBoolean, SQLiteInteger, SQLiteText } from "drizzle-orm/sqlite-core";
import { fieldFormat, parseProtectedPayload, protectedValueType } from "./envelope.mjs";

export function columnType(col) {
  if (!col || col.generated) return undefined;
  if (is(col, SQLiteText)) return "string";
  if (is(col, SQLiteInteger)) return "integer";
  if (is(col, SQLiteBoolean)) return "boolean";
}
export function rowKeys(table, columns) {
  const all = Object.entries(columns);
  const primary = getTableConfig(table).primaryKeys;
  const keys = primary.length ? primary[0].columns : all.filter(([, column]) => column.primary).map(([, column]) => column);
  if (primary.length > 1) return [];
  const result = keys.map(column => ({ column, key: all.find(([, value]) => value === column)?.[0] }));
  return result.every(({ column, key }) => key && (["string", "integer"].includes(columnType(column)) || is(column, SQLiteBigInt))) ? result : [];
}
export const validKeyValue = (col, value) => is(col, SQLiteBigInt) ?
  typeof value === "bigint" : value !== null && validColumnValue(col, value);
export const validColumnValue = (col, value) =>
  value === null ? !col.notNull : !!columnType(col) && protectedValueType(value) === columnType(col);
export function invalidColumnValue(col, key = false) {
  const type = columnType(col);
  const invalid = key && is(col, SQLiteBigInt) ? sql`typeof(${col}) <> 'blob'` :
    type === "string" ? sql`typeof(${col}) <> 'text'` :
    type === "boolean" ? sql`typeof(${col}) <> 'integer' OR ${col} NOT IN (0, 1)` :
      sql`typeof(${col}) <> 'integer' OR ${col} NOT BETWEEN -9007199254740991 AND 9007199254740991`;
  return (key || col.notNull) ? or(isNull(col), sql`(${invalid})`) : sql`${col} IS NOT NULL AND (${invalid})`;
}
export const keyMatch = (keys, values) => and(...keys.map(({ key, column }) => eq(column, values[key])));
export function sameColumnValue(col, value) {
  if (value === null) return isNull(col);
  // Preserve case-sensitive comparisons even for NOCASE source columns.
  return columnType(col) === "string" ?
    sql`cast(${col} as blob) = cast(${value} as blob)` : eq(col, value);
}


export function compatibleProtectedStorage({ protectedRecordId: id, protectedDetails: details }) {
  if (!is(id, SQLiteText) || !details || id.generated || details.generated || id.notNull !== details.notNull ||
      details.getSQLType().toUpperCase() !== "TEXT") return false;
  const sample = { format: fieldFormat, fields: {
    field: { recordId: "probe", envelope: { format: "pv-threshold-p256-hpke-v1", enc: "04" + "00".repeat(64), ct: "00".repeat(16) } },
    missing: null,
  } };
  try {
    const expected = JSON.stringify(parseProtectedPayload(sample));
    return details.mapToDriverValue(sample) === expected &&
      JSON.stringify(parseProtectedPayload(details.mapFromDriverValue(expected))) === expected;
  } catch { return false; }
}

export function inspectPhysicalTable(db, name) {
  return db.select({ name: sql`name`, type: sql`type`, required: sql`"notnull"`, primary: sql`pk` })
    .from(sql`pragma_table_info(${name})`);
}

export function physicalProtectedStorageMatches(actual, columns) {
  return [columns.protectedRecordId, columns.protectedDetails].every(col => {
    const item = actual.find(item => item.name === col.name);
    return item?.type?.trim().toUpperCase() === "TEXT" && Number(item.required) === Number(col.notNull);
  });
}


export function protectedColumnSpec(column) {
  const type = columnType(column);
  return type ? { type: type === "string" ? "text" : type, nullable: !column.notNull } : null;
}

export function protectedSourceMismatches(names, fields, columns) {
  return names.flatMap(field => {
    const expected = { type: fields[field].type, nullable: fields[field].nullable };
    const actual = protectedColumnSpec(columns[field]);
    return actual && actual.type === expected.type && actual.nullable === expected.nullable ? [] :
      [{ field, expected, actual }];
  });
}

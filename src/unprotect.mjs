import { and, eq, getTableColumns, getTableName, gt, is, isNull, or, sql } from "drizzle-orm";
import { SQLiteTable } from "drizzle-orm/sqlite-core";
import { defineProtectedFields, defineProtection, legacyPlaintextTables, mirroredRestorationFields, valueMatchesField } from "./fields.mjs";
import { fieldFormat, parseProtectedPayload } from "./envelope.mjs";
import { columnType, compatibleProtectedStorage, inspectPhysicalTable, invalidColumnValue,
  keyMatch, physicalProtectedStorageMatches, rowKeys, sameColumnValue, validKeyValue } from "./sqlite-schema.mjs";

const receipt = "tsuifudaUnprotectReceipt";
const receiptSql = "tsuifuda_unprotect_receipt";
const maxBody = 1024 * 1024;
const repairWindow = 5 * 60 * 1000;
const checkpointWindow = 24 * 60 * 60 * 1000;
const identifier = /^[a-zA-Z0-9_.-]{1,128}$/;
const keyId = value => typeof value === "string" && identifier.test(value);
const isSignature = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
function receiptEntries(raw) {
  if (raw === null) return {};
  if (isSignature(raw)) return {legacy:raw};
  let entries;
  try { entries = JSON.parse(raw); } catch { throw fail("invalid-row"); }
  if (!entries || Object.getPrototypeOf(entries) !== Object.prototype ||
      Object.entries(entries).some(([key, value]) => (key !== "legacy" && !isSignature(key)) || !isSignature(value))) {
    throw fail("invalid-row");
  }
  return entries;
}
const quote = name => '"' + name.replaceAll('"', '""') + '"';
const findColumn = (schema, name) => schema.find(col => col.name === name);
const sqlType = spec => spec.type === "text" ? "TEXT" : "INTEGER";
const sameBytes = (column, value) => value === null ? isNull(column) :
  sql`cast(${column} as blob) = cast(${value} as blob)`;
class RestoreError extends Error {
  constructor(code, status) { super(code); this.code = code; this.status = status; }
}
const fail = (code, status = 409) => new RestoreError(code,status);
const encode = data => new TextEncoder().encode(JSON.stringify(data));
const hex = data => Array.from(new Uint8Array(data), n => n.toString(16).padStart(2, "0")).join("");
const unhex = value => Uint8Array.from(value.match(/../g), pair => parseInt(pair, 16));

function selection({ schema, protection, table: name, fields }) {
  const spec = defineProtection(protection)[name];
  if (!spec || !Array.isArray(fields)) throw new TypeError("Unknown restoration scope");
  const requested = [...defineProtectedFields(...fields)].sort();
  if (requested.some(field => field === receipt || !Object.hasOwn(spec, field))) throw new TypeError("Unknown restoration field");
  const tables = [...new Set(Object.values(schema ?? {}))].filter(value => is(value, SQLiteTable) && getTableName(value) === name);
  if (tables.length !== 1) throw new TypeError("Unknown restoration table");
  const [table] = tables, columns = getTableColumns(table), keys = rowKeys(table, columns);
  if (!compatibleProtectedStorage(columns) || !keys.length || keys.some(({ key, column }) =>
    !["string", "integer"].includes(columnType(column)) || requested.includes(key)) ||
    requested.some(field => ["protectedDetails", "protectedRecordId"].includes(field))) {
    throw new TypeError("Unsupported restoration table or primary key");
  }
  return { name, table, columns, keys, spec, requested };
}

const keysNames = ({keys}) => keys.map(({column}) => column.name);

async function inspect(db, selected) {
  const {name, columns, keys} = selected, actual = await inspectPhysicalTable(db, name);
  const primary = actual.filter(col => Number(col.primary) > 0);
  if (!physicalProtectedStorageMatches(actual, columns) || primary.length !== keys.length ||
      keys.some(({column}) => !primary.some(col => col.name === column.name))) throw fail("schema-mismatch");
  return actual;
}

/** Read-only draft. No column, data, role, or protection configuration is changed. */
export async function draftUnprotection(settings) {
  const selected = selection(settings), actual = await inspect(settings.db, selected);
  const { name, columns, requested, spec } = selected;
  const statements = [], existing = [], targets = [];
  for (const field of requested) {
    // Existing Drizzle aliases are retained. New columns use the configured field name.
    const col = columns[field], physical = col?.name ?? field;
    if ([receiptSql, columns.protectedRecordId.name, columns.protectedDetails.name, ...keysNames(selected)]
        .some(name => name.toLowerCase() === physical.toLowerCase()) ||
        targets.some(target => target.column.toLowerCase() === physical.toLowerCase())) {
      throw fail("schema-mismatch");
    }
    const target = findColumn(actual, physical);
    if (target && (!col || (spec[field].type === "text" ? "string" : spec[field].type) !== columnType(col) ||
        target.type?.toUpperCase() !== sqlType(spec[field]) || Number(target.required) !== Number(col.notNull) ||
        (spec[field].nullable && col.notNull))) throw fail("schema-mismatch");
    if (target) existing.push(field);
    else statements.push("ALTER TABLE " + quote(name) + " ADD COLUMN " + quote(physical) + " " + sqlType(spec[field]) + ";");
    targets.push({ field, column: physical, type: spec[field].type, nullable: spec[field].nullable });
  }
  const marker = findColumn(actual, receiptSql);
  if (!marker) statements.push("ALTER TABLE " + quote(name) + " ADD COLUMN " + quote(receiptSql) + " TEXT;");
  else if (marker.type?.toUpperCase() !== "TEXT" || Number(marker.required)) throw fail("schema-mismatch");
  return { table: name, targets, existing, statements };
}

async function jsonBody(request) {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json") ||
      Number(request.headers.get("content-length")) > maxBody || !request.body) throw fail("bad-request",400);
  const reader = request.body.getReader();
  let text = "", size = 0;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    for (;;) {
      const {value,done} = await reader.read();
      if (done) break;
      if ((size += value.byteLength) > maxBody) throw fail("bad-request",400);
      text += decoder.decode(value,{stream:true});
    }
    const body = JSON.parse(text + decoder.decode());
    if (!body || Object.getPrototypeOf(body) !== Object.prototype) throw fail("bad-request",400);
    return body;
  } catch { await reader.cancel().catch(() => {}); throw fail("bad-request",400); }
}

const response = (body, status=200) => new Response(JSON.stringify(body), {
  status, headers: { "content-type":"application/json; charset=utf-8", "cache-control":"no-store",
    "x-content-type-options":"nosniff", "cross-origin-resource-policy":"same-origin" },
});

/** Mount only on an existing authenticated admin route. No CORS and no public operation API. */
export function createUnprotectionHandler(settings) {
  const { db, authorize, authorizeRow, authorizeComparison, authorizeRepair, authorizeRepairDetail, scope, publicKey, origin, authKey, campaign } = settings;
  const selected = selection(settings), {table, columns, keys, spec, requested, name} = selected;
  const url = new URL(origin);
  const path = settings.path ?? "/admin/tsuifuda-unprotect";
  if (typeof authorize !== "function" || typeof authorizeRow !== "function" || typeof scope !== "function" ||
      (authorizeComparison !== undefined && typeof authorizeComparison !== "function") ||
      (authorizeRepair !== undefined && typeof authorizeRepair !== "function") ||
      (authorizeRepairDetail !== undefined && (typeof authorizeRepairDetail !== "function" || typeof authorizeRepair !== "function")) ||
      typeof db?.select !== "function" || typeof db?.update !== "function" || !keyId(campaign) ||
      !/^04[a-f0-9]{128}$/.test(publicKey ?? "") || authKey?.algorithm?.name !== "HMAC" || authKey.algorithm.hash?.name !== "SHA-256" ||
      authKey.algorithm.length < 256 ||
      !authKey.usages.includes("sign") || !authKey.usages.includes("verify") ||
      origin !== url.origin || (url.protocol !== "https:" && !["localhost","127.0.0.1","[::1]"].includes(url.hostname))) {
    throw new TypeError("Invalid restoration configuration");
  }
  const destinations = Object.fromEntries(requested.map(field => [field, columns[field]]));
  const marker = columns[receipt];
  const usedColumns = [receiptSql, columns.protectedRecordId.name, columns.protectedDetails.name, ...keysNames(selected),
    ...Object.values(destinations).map(col => col?.name)].filter(Boolean).map(name => name.toLowerCase());
  if (new Set(usedColumns).size !== usedColumns.length || columnType(marker) !== "string" || marker.name !== receiptSql || marker.notNull ||
      requested.some(field => {
        const col = destinations[field];
        return !col || (spec[field].type === "text" ? "string" : spec[field].type) !== columnType(col) ||
          (spec[field].nullable && col.notNull) ||
          col === columns.protectedDetails || col === columns.protectedRecordId || col === marker;
      })) throw new TypeError("Prepare destination and receipt columns in the restoration schema first");

  const keyColumns = Object.fromEntries(keys.map(({key,column}) => [key,column]));
  const idColumn = columns.protectedRecordId, bodyColumn = columns.protectedDetails;
  const rawInvalid = or(...Object.values(destinations).map(column => invalidColumnValue(column)));
  const readSelection = { ids: keyColumns, id: idColumn, raw: sql`${bodyColumn}`, marker,
    plain: destinations, invalid: sql`case when ${rawInvalid} then 1 else 0 end` };
  const definition = requested.map(field => [field, spec[field].type, spec[field].nullable]);
  const partial = requested.length < Object.keys(spec).length;
  const mirrors = mirroredRestorationFields(settings.protection,name);
  const live = requested.every(field=>mirrors.includes(field));
  let receiptSlot;
  const slot = () => receiptSlot ??= crypto.subtle.digest("SHA-256", encode(requested)).then(hex);
  const getReceipt = async row => {
    const entries = receiptEntries(row.marker);
    return entries[await slot()] ?? entries.legacy;
  };
  const stableKeys = ids => keys.map(({key}) => ids[key]);
  const validKeys = ids => ids && typeof ids === "object" && Object.keys(ids).length === keys.length &&
    keys.every(({key,column}) => Object.hasOwn(ids,key) && validKeyValue(column, ids[key]));
  const prepared = async () => {
    const actual = await inspect(db, selected);
    for (const col of [marker, ...Object.values(destinations)]) {
      const type = columnType(col) === "string" ? "TEXT" : "INTEGER";
      const info = findColumn(actual,col.name);
      if (!info || info.type?.toUpperCase() !== type || Number(info.required) !== Number(col.notNull)) throw fail("schema-mismatch");
    }
  };
  const sign = async sequence => hex(await crypto.subtle.sign("HMAC", authKey, encode(sequence)));
  const legacySigned = (kind,row) => [kind, name, campaign, publicKey, definition, stableKeys(row.ids), row.id, row.raw];
  // Ignore changes to unselected field ciphertext for independent, field-wise envelopes.
  // A legacy grouped envelope still has to be authenticated as a whole.
  const signed = (kind,row) =>
    legacySigned(kind+"-selected-fields", {...row,raw:JSON.stringify(envelopeFor(row))});
  const ticketFor = (row,actor,expires,mode) => [...signed(mode === "compare" ? "compare-ticket-v1" : "ticket-v1",row), actor.subject, actor.deviceId, expires,
    requested.map(field => row.plain[field])];
  const repairTicketFor = (row,actor,expires,values,reviewed=false) =>
    [...signed(reviewed?"reviewed-repair-ticket-v1":"repair-ticket-v1",row),
    actor.subject,actor.deviceId,expires,row.marker,requested.map(field => row.plain[field]),requested.map(field => values[field])];
  const repairContext = (actor,row) => ({actor,table:name,ids:row.ids,recordId:row.id,fields:[...requested]});
  const receiptFor = (row,values) => sign([...signed("receipt-v1",row), requested.map(field => values[field])]);
  // Domain-separated key derived from the existing server-only authentication key.
  let checkpointKey;
  const keyForCheckpoint=()=>checkpointKey??=(async()=>{
    const raw=new Uint8Array(await crypto.subtle.sign("HMAC",authKey,encode(["tsuifuda-checkpoint-key-v1",name,campaign,publicKey,definition])));
    try { return await crypto.subtle.importKey("raw",raw,"AES-GCM",false,["encrypt","decrypt"]); }
    finally { raw.fill(0); }
  })();
  const associated=(actor,kind)=>encode(["tsuifuda-checkpoint-v1",kind,name,campaign,publicKey,definition,actor.subject,actor.deviceId]);
  async function sealCheckpoint(actor,kind,data) {
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const cipher=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:associated(actor,kind)},await keyForCheckpoint(),
      encode({...data,until:Date.now()+checkpointWindow}));
    return hex(iv)+hex(cipher);
  }
  async function openCheckpoint(actor,kind,token) {
    if (typeof token!=="string" || token.length<56 || token.length>maxBody || token.length%2 || !/^[a-f0-9]+$/.test(token)) throw fail("invalid-checkpoint",400);
    let data;
    try {
      const plaintext=await crypto.subtle.decrypt({name:"AES-GCM",iv:unhex(token.slice(0,24)),additionalData:associated(actor,kind)},
        await keyForCheckpoint(),unhex(token.slice(24)));
      data=JSON.parse(new TextDecoder().decode(plaintext));
    } catch { throw fail("invalid-checkpoint",403); }
    if (!Number.isSafeInteger(data?.until) || data.until<Date.now() || !validKeys(data.ids)) throw fail("invalid-checkpoint",409);
    return data;
  }
  const rowSnapshot=async row=>sign([...signed("checkpoint-row-v1",row),await getReceipt(row)??null,requested.map(field=>row.plain[field])]);
  const sourceSnapshot=row=>sign(signed("checkpoint-source-v1",row));
  async function resumeState(actor,row,token) {
    const checkpoint=await openCheckpoint(actor,"row",token);
    if (stableKeys(checkpoint.ids).some((value,i)=>!Object.is(value,stableKeys(row.ids)[i])) ||
        checkpoint.source!==await sourceSnapshot(row)) return "changed";
    if (await getReceipt(row)===checkpoint.result && checkpoint.result===await receiptFor(row,row.plain)) return "done";
    if (checkpoint.snapshot!==await rowSnapshot(row)) return "changed";
    return "ready";
  }
  async function openResumeRow(request,actor,filter,token) {
    const checkpoint=await openCheckpoint(actor,"row",token);
    const [row]=await db.select(readSelection).from(table).where(and(filter,keyMatch(keys,checkpoint.ids))).limit(1);
    if (!row) return {state:"changed"};
    await ensureRow(request,actor,row);
    if (typeof authorizeRepair!=="function" || await authorizeRepair(request,repairContext(actor,row))!==true ||
        (authorizeRepairDetail && await authorizeRepairDetail(request,repairContext(actor,row))!==true)) throw fail("forbidden",403);
    const state=await resumeState(actor,row,token);
    if (state!=="ready") return {state};
    const expires=Date.now()+120000;
    return {state,ids:row.ids,recordId:row.id,envelope:envelopeFor(row),publicKey,expires,
      ticket:await sign(ticketFor(row,actor,expires,"compare"))};
  }

  async function ensureRow(request, actor, row) {
    if (!validKeys(row.ids) || !await authorizeRow(request, { actor, table:name, ids:row.ids, recordId:row.id })) {
      throw fail("forbidden",403);
    }
    if (!keyId(row.id) || typeof row.raw !== "string" || row.invalid) throw fail("invalid-row");
  }
  async function currentStatus(row) {
    const entries = receiptEntries(row.marker), scoped = entries[await slot()];
    if (scoped !== undefined) return scoped === await receiptFor(row,row.plain) ? "done" : "review";
    if (entries.legacy === undefined) return "pending";
    const old = await sign([...legacySigned("receipt-v1",row),requested.map(field=>row.plain[field])]);
    return entries.legacy === old ? "done" : "review";
  }
  function envelopeFor(row) {
    let payload;
    try { payload = parseProtectedPayload(JSON.parse(row.raw)); } catch { throw fail("invalid-row"); }
    if (payload.format !== fieldFormat) return payload;
    const entries = requested.filter(field => Object.hasOwn(payload.fields, field)).map(field => [field,payload.fields[field]]);
    if (entries.length !== requested.length && !payload.legacy) throw fail("invalid-row");
    if (!entries.length) return payload.legacy;
    return {format:fieldFormat,fields:Object.fromEntries(entries),...(entries.length < requested.length ? {legacy:payload.legacy} : {})};
  }
  async function one(request, actor, filter, input) {
    const repairing=input.action==="repair", comparison=input.action==="compare";
    const showDetails=typeof authorizeRepairDetail==="function";
    const now=Date.now();
    if ((repairing && input.confirm!==true) || !validKeys(input.ids) || !Number.isSafeInteger(input.expires) || input.expires < now ||
        input.expires > now+(repairing?repairWindow:180000) || typeof input.ticket !== "string" || !/^[a-f0-9]{64}$/.test(input.ticket) ||
        !input.values || Object.getPrototypeOf(input.values) !== Object.prototype ||
        Object.keys(input.values).length !== requested.length ||
        requested.some(field => !Object.hasOwn(input.values,field) || !valueMatchesField(spec[field],input.values[field]))) {
      throw fail("bad-request",400);
    }
    const match = and(filter,keyMatch(keys,input.ids));
    const [row] = await db.select(readSelection).from(table).where(match).limit(1);
    if (!row) throw fail("conflict");
    await ensureRow(request,actor,row);
    if (repairing && (typeof authorizeRepair!=="function" ||
        await authorizeRepair(request,repairContext(actor,row))!==true)) throw fail("forbidden",403);
    if (repairing && showDetails && await authorizeRepairDetail(request,repairContext(actor,row))!==true) throw fail("forbidden",403);
    if (!comparison && !repairing) {
      const status = await currentStatus(row);
      if (status === "done") throw fail("already-processed");
      if (status === "review") throw fail("conflict");
    }
    const proof=repairing ? repairTicketFor(row,actor,input.expires,input.values,showDetails) :
      ticketFor(row,actor,input.expires,input.action);
    const validTicket = await crypto.subtle.verify("HMAC",authKey,unhex(input.ticket),encode(proof));
    if (!validTicket) throw fail("conflict");
    if (comparison) {
      if (input.resume!==undefined) {
        const state=await resumeState(actor,row,input.resume);
        if (state!=="ready") return {state};
        const checkpoint=await openCheckpoint(actor,"row",input.resume);
        if (checkpoint.result!==await receiptFor(row,input.values)) throw fail("conflict");
      }
      const fields=requested.filter(field => !Object.is(row.plain[field],input.values[field]));
      const outcome={state:fields.length?"different":"match"};
      // An absent destination on a pending row is normal, not an overwrite to authorize.
      const needsRepair=await getReceipt(row)!==undefined ? fields.length>0 || await currentStatus(row)==="review" :
        fields.some(field => row.plain[field]!==null);
      if (needsRepair && (!live || fields.length>0) && typeof authorizeRepair==="function" &&
          await authorizeRepair(request,repairContext(actor,row))===true &&
          (!showDetails || await authorizeRepairDetail(request,repairContext(actor,row))===true)) {
        const expires=Date.now()+repairWindow;
        outcome.repair={ticket:await sign(repairTicketFor(row,actor,expires,input.values,showDetails)),expires,fields,
          resume:input.resume??await sealCheckpoint(actor,"row",{ids:row.ids,source:await sourceSnapshot(row),
            snapshot:await rowSnapshot(row),result:await receiptFor(row,input.values)}),
          ...(showDetails ? {current:Object.fromEntries(fields.map(field=>[field,row.plain[field]]))} : {})};
      }
      return outcome;
    }
    if (!repairing && requested.some(field => row.plain[field] !== null && !Object.is(row.plain[field],input.values[field]))) throw fail("conflict");
    const copy = Object.fromEntries(requested.map(field => [field,input.values[field]]));
    const tagged = await receiptFor(row,copy);
    const entries = receiptEntries(row.marker);
    entries[await slot()] = tagged;
    const nextMarker = JSON.stringify(entries);
    const onlyOne = sql`(${db.select({n:sql`count(*)`}).from(table).where(match)}) = 1`;
    const changed = await db.update(table).set({ ...copy, [receipt]:nextMarker })
      .where(and(match,onlyOne,sameBytes(idColumn,row.id),sameBytes(bodyColumn,row.raw),sameBytes(marker,row.marker),
        ...requested.map(field => sameColumnValue(destinations[field],row.plain[field]))))
      .returning({marker,plain:destinations});
    if (changed.length !== 1 || changed[0].marker !== nextMarker ||
        requested.some(field => !Object.is(changed[0].plain[field],copy[field]))) throw fail("conflict");
    return {state:"done"};
  }
  return async function handle(request) {
    try {
      const requestUrl = new URL(request.url);
      if (requestUrl.origin !== origin || requestUrl.pathname !== path || request.method !== "POST" ||
          request.headers.get("origin") !== origin) throw fail("forbidden",403);
      const input = await jsonBody(request);
      if (!["preview","next","write","audit","recheck","compare","repair","resume-row"].includes(input.action)) throw fail("bad-request",400);
      // The host verifies existing admin permissions AND the active device. Never trust a device ID from body.
      const actor = await authorize(request,{action:input.action,table:name,fields:[...requested]});
      if (!actor || !keyId(actor.subject) || !keyId(actor.deviceId)) throw fail("forbidden",403);
      // A comparison is a plaintext equality check. The host must explicitly authorize that access.
      let canCompare;
      if (["preview","recheck","compare","repair","resume-row"].includes(input.action)) {
        canCompare = typeof authorizeComparison === "function" && await authorizeComparison(request,actor) === true;
        if (!canCompare && input.action !== "preview") throw fail("forbidden",403);
      }
      const filter = scope(actor);
      if (!filter || typeof filter.getSQL !== "function") throw fail("forbidden",403);
      await prepared();
      if (["write","compare","repair"].includes(input.action)) return response(await one(request,actor,filter,input));
      if (input.action==="resume-row") return response(await openResumeRow(request,actor,filter,input.resume));
      if (input.checkpoint!==undefined && (!["recheck","next"].includes(input.action)||input.cursor!=null)) throw fail("bad-request",400);
      const cursor = input.checkpoint===undefined ? input.cursor ?? null : (await openCheckpoint(actor,input.action,input.checkpoint)).ids;
      if (cursor !== null && !validKeys(cursor)) throw fail("bad-request",400);
      const after = cursor === null ? undefined : or(...keys.map(({key,column},index) =>
        and(...keys.slice(0,index).map(part => eq(part.column,cursor[part.key])),gt(column,cursor[key]))));
      const preview = input.action === "preview", recheck = input.action === "recheck";
      const limit = preview ? 25 : 5;
      const rows = await db.select(readSelection).from(table).where(and(filter,after))
        .orderBy(...keys.map(part => part.column)).limit(limit);
      const jobs = [];
      const counts = {pending:0,done:0,review:0};
      for (const row of rows) {
        await ensureRow(request,actor,row);
        const envelope = envelopeFor(row);
        if (!recheck) {
          const status = await currentStatus(row);
          counts[status]++;
          if (preview) continue;
          if (status === "review" && !live) throw fail("conflict");
          if (status !== "pending" || input.action === "audit") continue;
        }
        const expires = Date.now()+120000;
        jobs.push({ids:row.ids,recordId:row.id,envelope,expires,
          ticket:await sign(ticketFor(row,actor,expires,recheck ? "compare" : "write"))});
      }
      const nextCursor = rows.length === limit ? rows.at(-1).ids : null;
      if (preview) return response({table:name,fields:requested,...(partial?{partial:true}:{}),...(live?{live:true}:{}),...counts,canCompare,cursor:nextCursor});
      return response({scanned:rows.length,pending:counts.pending+(live && input.action==="audit"?counts.review:0),rows:jobs,
        publicKey:input.action === "next" || recheck ? publicKey : undefined,cursor:nextCursor,
        ...((input.action==="next"||recheck) ? { checkpoint:nextCursor===null?null:await sealCheckpoint(actor,input.action,{ids:nextCursor}) } : {})});
    } catch (error) {
      return error instanceof RestoreError ? response({error:error.code},error.status) : response({error:"operation-failed"},500);
    }
  };
}

/** Trusted deployment job only: after verification and the application cutover, drop retired field envelopes. */
export function createUnprotectionCleanup(settings) {
  const {db, nextProtection, scope} = settings;
  const selected = selection(settings);
  const {name, table, columns, keys, spec, requested} = selected;
  const next = defineProtection(nextProtection)[name];
  const keep = Object.keys(spec).filter(field=>!requested.includes(field));
  if (!keep.length || !next || Object.keys(next).length!==keep.length ||
      keep.some(field=>next[field]?.type!==spec[field].type || next[field]?.nullable!==spec[field].nullable) ||
      mirroredRestorationFields(nextProtection,name).length || legacyPlaintextTables(nextProtection).includes(name) ||
      typeof db?.select!=="function" || !scope || typeof scope.getSQL!=="function") {
    throw new TypeError("Cleanup requires the final configuration with only the remaining protected fields");
  }
  const idColumn=columns.protectedRecordId, bodyColumn=columns.protectedDetails;
  const targetColumns=requested.map(field=>columns[field]);
  if (targetColumns.some(col=>!columnType(col))) throw new TypeError("Missing restored plaintext column");
  const ids=Object.fromEntries(keys.map(({key,column})=>[key,column]));
  return Object.freeze({
    async runBatch({cursor=null,limit=50,apply=false,confirmedCutover=false}={}) {
      if (!Number.isSafeInteger(limit) || limit<1 || limit>100 || typeof apply!=="boolean" ||
          (apply && (confirmedCutover!==true || typeof db.update!=="function")) ||
          (cursor!==null && (typeof cursor!=="object" || Object.keys(cursor).length!==keys.length ||
            keys.some(({key,column})=>!Object.hasOwn(cursor,key) || !validKeyValue(column,cursor[key]))))) {
        throw new TypeError("Invalid cleanup options or cutover is not confirmed");
      }
      // Validate actual columns without exposing the restored values to the job result.
      const draft=await draftUnprotection(settings);
      if (draft.existing.length!==requested.length) throw fail("schema-mismatch");
      const after=cursor===null?undefined:or(...keys.map(({key,column},index)=>
        and(...keys.slice(0,index).map(part=>eq(part.column,cursor[part.key])),gt(column,cursor[key]))));
      const invalidPlain=or(...targetColumns.map((col,i)=>or(invalidColumnValue(col),
        spec[requested[i]].nullable?undefined:isNull(col))));
      const rows=await db.select({ids,id:idColumn,raw:rawExpression(bodyColumn),
        invalid:sql`case when ${invalidPlain} then 1 else 0 end`}).from(table).where(and(scope,after))
        .orderBy(...keys.map(part=>part.column)).limit(limit);
      const result={scanned:rows.length,eligible:0,removed:0,conflicts:0,legacy:0,cursor:rows.length===limit?rows.at(-1).ids:null};
      const jobs=[];
      for (const row of rows) {
        if (!keyId(row.id) || typeof row.raw!=="string" || row.invalid ||
            keys.some(({key,column})=>!validKeyValue(column,row.ids[key]))) throw fail("invalid-row");
        let payload;
        try { payload=parseProtectedPayload(JSON.parse(row.raw)); } catch { throw fail("invalid-row"); }
        // A grouped envelope does not tell us which fields it contains without opening it.
        if (payload.format!==fieldFormat || payload.legacy) {result.legacy++;continue;}
        if (keep.some(field=>!Object.hasOwn(payload.fields,field))) throw fail("invalid-row");
        if (!requested.some(field=>Object.hasOwn(payload.fields,field))) continue;
        const fields=Object.fromEntries(Object.entries(payload.fields).filter(([field])=>!requested.includes(field)));
        jobs.push({row,payload:{format:fieldFormat,fields}});
      }
      result.eligible=jobs.length;
      if (!apply) return result;
      for (const {row,payload} of jobs) {
        const match=and(scope,keyMatch(keys,row.ids));
        const onlyOne=sql`(${db.select({n:sql`count(*)`}).from(table).where(match)}) = 1`;
        const changed=await db.update(table).set({protectedDetails:payload})
          .where(and(match,onlyOne,sameBytes(idColumn,row.id),sameBytes(bodyColumn,row.raw),sql`not (${invalidPlain})`))
          .returning({id:idColumn});
        if (changed.length===1) result.removed++;
        else result.conflicts++;
      }
      return result;
    },
  });
}

const rawExpression=column=>sql`${column}`;

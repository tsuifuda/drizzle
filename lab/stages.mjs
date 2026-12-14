export const stages={
  plain:{plain:["email","name"], protected:[]},
  "add-email":{plain:["email","name"],protected:["email"],mirror:["email"],readMirror:true,legacy:true,compare:["email"],job:"backfill"},
  "email-protected":{plain:["name"],protected:["email"]},
  "add-name":{plain:["name"],protected:["email","name"],mirror:["name"],readMirror:true,compare:["name"],job:"backfill"},
  "both-protected":{plain:[],protected:["email","name"]},
  "restore-email":{plain:["email"],protected:["email","name"],mirror:["email"],compare:["email"],restore:true},
  "read-email":{plain:["email"],protected:["email","name"],mirror:["email"],readMirror:true,compare:["email"],restore:true},
  "email-plain":{plain:["email"],protected:["name"],job:"cleanup"},
  "restore-name":{plain:["email","name"],protected:["name"],mirror:["name"],compare:["name"],restore:true},
  "read-name":{plain:["email","name"],protected:["name"],mirror:["name"],readMirror:true,compare:["name"],restore:true},
  "all-plain":{plain:["email","name"],protected:[]},
};
export const stageNames=Object.keys(stages);
const missing=(...names)=>"protected_details IS NULL OR "+names.map(name=>"json_type(protected_details,'$.fields."+name+"') IS NULL").join(" OR ");
const fences={
  "email-protected":missing("email"),
  "both-protected":missing("email","name"),
  "read-email":missing("email","name"),
  "email-plain":missing("email","name"),
  "restore-name":"json_type(protected_details,'$.fields.email') IS NOT NULL",
  "read-name":"name IS NULL OR "+missing("name"),
  "all-plain":"name IS NULL OR "+missing("name"),
};
export const reviewedStages=new Set(Object.keys(fences));
const storageRebuild=(table,defs,cols)=>[
  "CREATE TABLE "+table+" ("+defs+");",
  "INSERT INTO "+table+" ("+cols+") SELECT "+cols+" FROM inquiries;",
  "DROP TABLE inquiries;",
  "ALTER TABLE "+table+" RENAME TO inquiries;",
].join("\n");
const commands={
  "add-email":"ALTER TABLE inquiries ADD COLUMN protected_record_id TEXT;\nALTER TABLE inquiries ADD COLUMN protected_details TEXT;\nALTER TABLE inquiries ADD COLUMN tsuifuda_unprotect_receipt TEXT;",
  "email-protected":storageRebuild("inquiries_email","id INTEGER PRIMARY KEY, subject TEXT NOT NULL, name TEXT NOT NULL, protected_record_id TEXT NOT NULL UNIQUE, protected_details TEXT NOT NULL, tsuifuda_unprotect_receipt TEXT","id,subject,name,protected_record_id,protected_details,tsuifuda_unprotect_receipt"),
  "both-protected":"ALTER TABLE inquiries DROP COLUMN name;",
  "restore-email":"ALTER TABLE inquiries ADD COLUMN email TEXT;",
  "restore-name":"ALTER TABLE inquiries ADD COLUMN name TEXT;",
  "all-plain":storageRebuild("inquiries_plain","id INTEGER PRIMARY KEY, subject TEXT NOT NULL, email TEXT, name TEXT NOT NULL","id,subject,email,name"),
};
// A stage migration always updates Lab metadata; only these stages change inquiries.
export const changesInquirySchema = stage => Object.hasOwn(commands, stage);
export function migrationFor(previous,next,profile){
  if(!["existing","fresh"].includes(profile)) throw Error("Unknown lab profile");
  const index=stageNames.indexOf(next);
  if(index<1 || stageNames[index-1]!==previous) throw Error("Stages must advance in order");
  const guard=fences[next]?" AND NOT EXISTS (SELECT 1 FROM inquiries WHERE "+fences[next]+")":"";
  return "INSERT INTO lab_guard SELECT CASE WHEN EXISTS (SELECT 1 FROM lab_state WHERE id=1 AND stage='"+previous+"' AND profile='"+profile+"')"+guard+" THEN 1 ELSE 0 END;\n"+
    (changesInquirySchema(next)?commands[next]+"\n":"")+"UPDATE lab_state SET stage='"+next+"' WHERE id=1;\nDELETE FROM lab_guard;\n";
}

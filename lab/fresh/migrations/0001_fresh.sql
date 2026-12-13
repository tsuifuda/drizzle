CREATE TABLE lab_state (id INTEGER PRIMARY KEY CHECK (id=1), stage TEXT NOT NULL, profile TEXT NOT NULL CHECK (profile IN ('existing','fresh')));
INSERT INTO lab_state VALUES (1, 'both-protected', 'fresh');
CREATE TABLE lab_guard (ok INTEGER NOT NULL CHECK (ok=1));
CREATE TABLE lab_device (id TEXT PRIMARY KEY, proof TEXT NOT NULL, public_key TEXT NOT NULL);
CREATE TABLE lab_record (id TEXT PRIMARY KEY, enc TEXT NOT NULL);
CREATE TABLE lab_nonce (nonce TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);
CREATE TABLE inquiries (id INTEGER PRIMARY KEY, subject TEXT NOT NULL, protected_record_id TEXT NOT NULL UNIQUE, protected_details TEXT NOT NULL, tsuifuda_unprotect_receipt TEXT);

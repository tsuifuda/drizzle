CREATE TABLE lab_state (id INTEGER PRIMARY KEY CHECK (id=1), stage TEXT NOT NULL, profile TEXT NOT NULL CHECK (profile IN ('existing','fresh')));
INSERT INTO lab_state VALUES (1, 'plain', 'existing');
CREATE TABLE lab_guard (ok INTEGER NOT NULL CHECK (ok=1));
CREATE TABLE lab_device (id TEXT PRIMARY KEY, proof TEXT NOT NULL, public_key TEXT NOT NULL);
CREATE TABLE lab_record (id TEXT PRIMARY KEY, enc TEXT NOT NULL);
CREATE TABLE lab_nonce (nonce TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);
CREATE TABLE inquiries (id INTEGER PRIMARY KEY, subject TEXT NOT NULL, email TEXT, name TEXT NOT NULL);
WITH RECURSIVE seed(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seed WHERE n<16)
INSERT INTO inquiries SELECT n, 'Synthetic request '||n, CASE WHEN n=1 THEN NULL WHEN n=2 THEN '' ELSE 'case-'||n||'@example.invalid' END, 'Sample '||n FROM seed;

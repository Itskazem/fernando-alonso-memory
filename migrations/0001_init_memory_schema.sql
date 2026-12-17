-- Migration number: 0001 	 2026-12-10T14:31:40.613Z

-- Central AI shared memory
-- Version: 0001

CREATE TABLE memories (
    id TEXT PRIMARY KEY,
    category TEXT NOT NULL CHECK (
        category IN ('profile', 'projects', 'preferences', 'knowledge')
    ),
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    source TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'archived')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_memories_category
    ON memories(category);

CREATE INDEX idx_memories_status
    ON memories(status);

CREATE INDEX idx_memories_source
    ON memories(source);

CREATE TABLE audit_log (
    id TEXT PRIMARY KEY,
    memory_id TEXT,
    action TEXT NOT NULL CHECK (
        action IN ('create', 'update', 'archive', 'delete')
    ),
    source TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_audit_memory
    ON audit_log(memory_id);

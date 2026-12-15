-- Viewer-scoped opaque references. Lists never expose an internal user id:
-- each viewer receives a random token per person they can see, and only that
-- viewer can resolve it. Two viewers never see the same token for one person.
CREATE TABLE IF NOT EXISTS opaque_refs (
  token      TEXT PRIMARY KEY,
  viewer_id  TEXT NOT NULL,
  target_id  TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (viewer_id, target_id)
);
CREATE INDEX IF NOT EXISTS idx_opaque_refs_viewer ON opaque_refs (viewer_id);

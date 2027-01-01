-- The ID is the audio filename stem. Only legacy IDs may lack a timestamp.
CREATE TABLE IF NOT EXISTS recordings (
    id TEXT PRIMARY KEY NOT NULL,
    recorded_at TEXT,
    duration_ms INTEGER,
    transcript TEXT,
    original_transcript TEXT,
    status TEXT,
    problem TEXT,
    reason TEXT
);

CREATE VIEW IF NOT EXISTS history AS
SELECT recorded_at,
       round(duration_ms / 1000.0, 1) AS seconds,
       transcript,
       original_transcript,
       'recordings/' || id || '.webm' AS audio_path,
       id
FROM recordings;

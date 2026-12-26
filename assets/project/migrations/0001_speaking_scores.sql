-- 一次评测一行。question_key 是“题型:题号”，result_json 存最终内容结果（失败时存错误说明）。
CREATE TABLE IF NOT EXISTS speaking_jobs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  question_key TEXT NOT NULL,
  audio_hash TEXT NOT NULL,
  duration REAL NOT NULL,
  status TEXT NOT NULL,
  content_only INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  result_json TEXT
);
CREATE INDEX IF NOT EXISTS speaking_jobs_user_created ON speaking_jobs (user_id, created_at);

-- 声音证据：词、音素、停顿、档位、听写，以及 Azure 的原始事件。
CREATE TABLE IF NOT EXISTS speaking_evidence (
  job_id TEXT PRIMARY KEY,
  evidence_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- 评分当时的题目材料。
CREATE TABLE IF NOT EXISTS speaking_task_snapshots (
  job_id TEXT PRIMARY KEY,
  task_type TEXT NOT NULL,
  material_json TEXT NOT NULL
);

-- 看图题当时用的图。
CREATE TABLE IF NOT EXISTS speaking_image_snapshots (
  job_id TEXT PRIMARY KEY,
  mime TEXT NOT NULL,
  image_base64 TEXT NOT NULL
);

-- 每次模型调用的原始回复；失败记在带 -error 后缀的 provider 下。查“为什么没出分”先看这里。
CREATE TABLE IF NOT EXISTS speaking_provider_responses (
  job_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  purpose TEXT NOT NULL,
  response_json TEXT NOT NULL,
  PRIMARY KEY (job_id, provider, purpose)
);

-- 初始表结构。改结构请新增迁移文件，不要改这个文件。

-- 职业。source: esco（欧盟 ESCO）/ extra（手工补充）/ user（用户填写）
-- status: active（公开）/ pending（用户填写，待审核，可用但不进目录和搜索引擎）/ hidden
CREATE TABLE occupations (
  id            INTEGER PRIMARY KEY,
  slug          TEXT    NOT NULL UNIQUE,
  source        TEXT    NOT NULL CHECK (source IN ('esco', 'extra', 'user')),
  source_ref    TEXT,
  isco          TEXT,                       -- ISCO-08 四位小类；非在职身份和用户填写为空
  isco2         TEXT    NOT NULL,           -- ISCO-08 两位中类；X0 = 其他身份，X9 = 用户填写
  status        TEXT    NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'pending', 'hidden')),
  message_count INTEGER NOT NULL DEFAULT 0, -- 公开可见的留言数
  created_at    INTEGER NOT NULL
);
CREATE INDEX idx_occupations_isco2 ON occupations (isco2, status);
CREATE INDEX idx_occupations_status ON occupations (status, created_at);

CREATE TABLE occupation_names (
  occupation_id INTEGER NOT NULL REFERENCES occupations (id),
  lang          TEXT    NOT NULL,
  name          TEXT    NOT NULL,
  aliases       TEXT    NOT NULL DEFAULT '[]', -- JSON 数组
  PRIMARY KEY (occupation_id, lang)
);
CREATE INDEX idx_occupation_names_name ON occupation_names (name COLLATE NOCASE);

-- 主题标签。名称在 src/locales/*.json 的 tag.<slug>
CREATE TABLE tags (
  id     INTEGER PRIMARY KEY,
  slug   TEXT    NOT NULL UNIQUE,
  sort   INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);

INSERT INTO tags (id, slug, sort) VALUES
  (1,  'productivity', 10),
  (2,  'job-loss',     20),
  (3,  'income',       30),
  (4,  'reskilling',   40),
  (5,  'work-joy',     50),
  (6,  'creativity',   60),
  (7,  'fairness',     70),
  (8,  'privacy',      80),
  (9,  'education',    90),
  (10, 'hopes',        100),
  (11, 'regulation',   110);

-- 留言。status: visible / auto_hidden（举报达到阈值）/ hidden（管理员隐藏）
-- reviewed = 1 表示管理员复核后恢复，之后不再被举报自动隐藏
CREATE TABLE messages (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  occupation_id INTEGER NOT NULL REFERENCES occupations (id),
  lang          TEXT    NOT NULL,
  country       TEXT,
  sentiment     TEXT    NOT NULL CHECK (sentiment IN ('optimistic', 'cautious', 'mixed', 'worried', 'indifferent')),
  content       TEXT    NOT NULL,
  like_count    INTEGER NOT NULL DEFAULT 0,
  comment_count INTEGER NOT NULL DEFAULT 0,
  report_count  INTEGER NOT NULL DEFAULT 0,
  status        TEXT    NOT NULL DEFAULT 'visible' CHECK (status IN ('visible', 'auto_hidden', 'hidden')),
  reviewed      INTEGER NOT NULL DEFAULT 0,
  voter_id      TEXT    NOT NULL,
  ip_hash       TEXT    NOT NULL,
  created_at    INTEGER NOT NULL
);
CREATE INDEX idx_messages_new      ON messages (status, id DESC);
CREATE INDEX idx_messages_hot      ON messages (status, like_count DESC, id DESC);
CREATE INDEX idx_messages_occ_new  ON messages (occupation_id, status, id DESC);
CREATE INDEX idx_messages_occ_hot  ON messages (occupation_id, status, like_count DESC, id DESC);
CREATE INDEX idx_messages_voter    ON messages (voter_id, created_at);
CREATE INDEX idx_messages_ip       ON messages (ip_hash, created_at);

CREATE TABLE message_tags (
  message_id INTEGER NOT NULL REFERENCES messages (id),
  tag_id     INTEGER NOT NULL REFERENCES tags (id),
  PRIMARY KEY (message_id, tag_id)
) WITHOUT ROWID; -- 不占用 last_insert_rowid()，留言和标签才能在同一批语句里写入
CREATE INDEX idx_message_tags_tag ON message_tags (tag_id, message_id DESC);

-- 点赞。主键保证同一设备对同一留言只能点一次；ip_hash 用来限制同一 IP 对同一留言的点赞数
CREATE TABLE likes (
  message_id INTEGER NOT NULL REFERENCES messages (id),
  voter_id   TEXT    NOT NULL,
  ip_hash    TEXT    NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (message_id, voter_id)
);
CREATE INDEX idx_likes_voter ON likes (voter_id, created_at);
CREATE INDEX idx_likes_ip    ON likes (message_id, ip_hash);
CREATE INDEX idx_likes_ip_time ON likes (ip_hash, created_at);

CREATE TABLE comments (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id   INTEGER NOT NULL REFERENCES messages (id),
  lang         TEXT    NOT NULL,
  content      TEXT    NOT NULL,
  report_count INTEGER NOT NULL DEFAULT 0,
  status       TEXT    NOT NULL DEFAULT 'visible' CHECK (status IN ('visible', 'auto_hidden', 'hidden')),
  reviewed     INTEGER NOT NULL DEFAULT 0,
  voter_id     TEXT    NOT NULL,
  ip_hash      TEXT    NOT NULL,
  created_at   INTEGER NOT NULL
);
CREATE INDEX idx_comments_message ON comments (message_id, status, id);
CREATE INDEX idx_comments_voter   ON comments (voter_id, created_at);
CREATE INDEX idx_comments_ip      ON comments (ip_hash, created_at);
CREATE INDEX idx_comments_status  ON comments (status, id DESC);

-- 举报。同一设备或同一 IP 对同一对象只算一次
CREATE TABLE reports (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  target_type TEXT    NOT NULL CHECK (target_type IN ('message', 'comment')),
  target_id   INTEGER NOT NULL,
  voter_id    TEXT    NOT NULL,
  ip_hash     TEXT    NOT NULL,
  created_at  INTEGER NOT NULL,
  UNIQUE (target_type, target_id, voter_id)
);
CREATE INDEX idx_reports_target ON reports (target_type, target_id, ip_hash);
CREATE INDEX idx_reports_voter  ON reports (voter_id, created_at);
CREATE INDEX idx_reports_ip     ON reports (ip_hash, created_at);

-- 全站计数，避免首页每次都全表统计。
-- key: messages / occupations / sentiment:<值> / country:<两位代码>
CREATE TABLE stat_counters (
  key   TEXT    PRIMARY KEY,
  value INTEGER NOT NULL DEFAULT 0
);

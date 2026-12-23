-- 管理登录的尝试记录，用来限流：同一 IP 每小时最多试几次见 src/lib/constants.ts 的 ADMIN_LOGIN_PER_HOUR。
-- 只存 IP 的加盐哈希。登录成功会清掉这个 IP 的记录；超过一小时的记录在下次有人尝试登录时清掉。
CREATE TABLE admin_login_attempts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  ip_hash    TEXT    NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_admin_login_ip   ON admin_login_attempts (ip_hash, created_at);
CREATE INDEX idx_admin_login_time ON admin_login_attempts (created_at);

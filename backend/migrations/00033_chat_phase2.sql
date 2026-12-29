-- +goose Up
-- Tin nhắn đợt 2: thẻ chuyến hàng / phiếu cân / công việc, chuyển tiếp, đưa ảnh vào soát phiếu, hạn lưu tệp, thông báo đẩy.
ALTER TABLE chat_message ADD COLUMN card jsonb,           -- ảnh chụp thông tin lúc gửi, không có số tiền
  ADD COLUMN fwd_name varchar(200),                       -- tên người gửi tin gốc
  ADD COLUMN files_gone int NOT NULL DEFAULT 0;           -- số tệp đã xóa do hết hạn lưu
ALTER TABLE vt_upload DROP CONSTRAINT vt_upload_source_check;
ALTER TABLE vt_upload ADD CONSTRAINT vt_upload_source_check CHECK (source IN ('WEB','MOBILE','ZALO','CHAT'));

CREATE TABLE sys_push_key (id int PRIMARY KEY DEFAULT 1 CHECK (id = 1), public_key text NOT NULL, private_key text NOT NULL);
CREATE TABLE sys_push_sub (
  id bigserial PRIMARY KEY, user_id bigint NOT NULL REFERENCES sys_user(id) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE, p256dh text NOT NULL, auth text NOT NULL, origin text NOT NULL,
  token_version int NOT NULL, -- đổi mật khẩu là mọi máy cũ thôi nhận thông báo
  created_at timestamptz NOT NULL DEFAULT now(), seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON sys_push_sub (user_id);
REVOKE ALL ON sys_push_key, sys_push_sub FROM hrm_ro;

INSERT INTO sys_param (code, group_code, name, value, note) VALUES
('CHAT_PUSH_TEXT','SYSTEM','Hiện nội dung tin nhắn trên thông báo đẩy (1 = hiện)','0','0: chỉ hiện tên người / đội gửi, không lộ nội dung trên màn hình khóa'),
('CHAT_FILE_DAYS','SYSTEM','Số ngày giữ ảnh và tệp trong tin nhắn','0','0 = giữ mãi. Từ 32 trở lên: quá số ngày này ảnh và tệp bị XÓA HẲN, chữ trong tin vẫn còn. Ảnh đã đưa vào soát phiếu không bị xóa')
ON CONFLICT (code) DO NOTHING;

-- +goose Down
DELETE FROM sys_param WHERE code IN ('CHAT_PUSH_TEXT','CHAT_FILE_DAYS');
DROP TABLE sys_push_sub, sys_push_key;
UPDATE vt_upload SET source = 'WEB' WHERE source = 'CHAT';
ALTER TABLE vt_upload DROP CONSTRAINT vt_upload_source_check;
ALTER TABLE vt_upload ADD CONSTRAINT vt_upload_source_check CHECK (source IN ('WEB','MOBILE','ZALO'));
ALTER TABLE chat_message DROP COLUMN card, DROP COLUMN fwd_name, DROP COLUMN files_gone;

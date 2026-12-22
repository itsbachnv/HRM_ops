-- +goose Up
INSERT INTO sys_suggest_key (key, label, feature_code) VALUES ('payslip.reply','Bảng lương › Trả lời phản hồi phiếu lương','1603');
INSERT INTO sys_text_template (suggest_key, content, seq) VALUES
('payslip.reply','Đã kiểm tra, số liệu đúng',10),('payslip.reply','Đã điều chỉnh, sẽ bổ sung vào kỳ sau',20),('payslip.reply','Vui lòng gửi minh chứng để kế toán kiểm tra',30);

-- +goose Down
DELETE FROM sys_text_template WHERE suggest_key = 'payslip.reply';
DELETE FROM sys_suggest_key WHERE key = 'payslip.reply';

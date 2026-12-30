-- +goose Up
-- Gọi thoại, gọi video trong tin nhắn riêng. Kết quả cuộc gọi nằm ở chat_message.card (kind = CALL), không cần bảng riêng.
INSERT INTO sys_param (code, group_code, name, value, note) VALUES
('CHAT_CALL','SYSTEM','Cho gọi thoại, gọi video trong tin nhắn riêng (1 = bật)','1','0: ẩn nút gọi. Tiếng và hình đi thẳng giữa hai máy, không ghi lại; trong cuộc trò chuyện chỉ có dòng ghi giờ và thời lượng')
ON CONFLICT (code) DO NOTHING;

-- +goose Down
DELETE FROM sys_param WHERE code = 'CHAT_CALL';

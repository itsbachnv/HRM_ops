-- +goose Up
INSERT INTO sys_param (code, group_code, name, value, note) VALUES
('STD_WORKDAYS','PAYROLL','Ngày công chuẩn / tháng','26',NULL),
('STD_HOURS','PAYROLL','Giờ / công','8',NULL),
('OT_RATE_NORMAL','PAYROLL','Hệ số OT ngày thường','1.5',NULL),
('OT_RATE_WEEKEND','PAYROLL','Hệ số OT ngày nghỉ (Chủ nhật)','2.0',NULL),
('INS_EMP_RATE','PAYROLL','Tỷ lệ bảo hiểm người lao động đóng','0.105','Kế toán kiểm tra lại theo quy định hiện hành'),
('INS_APPLY_TYPES','PAYROLL','Loại NV phải đóng BH (cách nhau dấu phẩy)','OFFICIAL',NULL),
('ROUND_TO','PAYROLL','Làm tròn tiền (đ)','1000',NULL),
('LEAVE_WORK_VALUE','ATTEND','Số công tính cho ngày phép','1','Phép có lương = 1 công; đặt 0 nếu phép không lương'),
('ATT_EDIT_SAME_DAY','ATTEND','Chỉ sửa điểm danh trong ngày (1 = bật)','1',NULL),
('LD_ROUND_TO','SYSTEM','Làm tròn tiền chia bốc xếp (đ)','1000',NULL),
('VT_CONF_GREEN','VEHICLE','Ngưỡng tin cậy xanh','0.9',NULL),
('VT_CONF_YELLOW','VEHICLE','Ngưỡng tin cậy vàng','0.6',NULL),
('VT_MAX_AGE_DAYS','VEHICLE','Phiếu cân không quá số ngày trước','30',NULL),
('WMS_URL','SYSTEM','Đường dẫn hệ thống kho','',NULL);

INSERT INTO wk_shift (code, name, start_time, end_time, break_minutes, work_value, is_night, color) VALUES
('HC','Hành chính','08:00','17:00',60,1,false,'#b8f5d0'),
('S','Ca sáng','06:00','14:00',30,1,false,'#e9edff'),
('C','Ca chiều','14:00','22:00',30,1,false,'#fff0d4'),
('D','Ca đêm','22:00','06:00',30,1,true,'#3b4a8f');

INSERT INTO ld_cargo_type (code, name) VALUES
('THEP','Thép cuộn / thép thanh'),('XIMANG','Xi măng bao'),('GAO','Gạo bao'),('PALLET','Hàng pallet'),('KHAC','Hàng khác');

-- +goose Down
DELETE FROM ld_cargo_type; DELETE FROM wk_shift; DELETE FROM sys_param;

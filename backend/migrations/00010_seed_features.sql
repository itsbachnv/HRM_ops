-- +goose Up
INSERT INTO sys_module (code, name, sort) VALUES
('10','Hệ thống',90),('11','Chấm công',30),('12','Nhân sự',40),('13','Lịch & công việc',10),
('14','Bốc xếp',50),('15','Kiểm kê xe hàng',60),('16','Lương',70),('17','Kho',80);

INSERT INTO sys_feature (code, module_code, name, route, screen_type, sort) VALUES
('1001','10','Người dùng','/f/1001','META',1),
('1002','10','Vai trò & phân quyền','/f/1002','CUSTOM',2),
('1003','10','Danh mục tính năng','/f/1003','META',3),
('1004','10','Khai báo SEARCH / SEARCHFLD','/f/1004','CUSTOM',4),
('1005','10','Tham số hệ thống','/f/1005','META',5),
('1006','10','Nhật ký thao tác','/f/1006','META',6),
('1101','11','Điểm danh hằng ngày','/f/1101','CUSTOM',1),
('1102','11','Khai báo chấm công bù','/f/1102','CUSTOM',2),
('1103','11','Duyệt chấm công bù','/f/1103','CUSTOM',3),
('1104','11','Bảng công tháng','/f/1104','CUSTOM',4),
('1105','11','Ca làm việc','/f/1105','META',5),
('1106','11','Khóa kỳ công','/f/1106','CUSTOM',6),
('1201','12','Hồ sơ nhân sự','/f/1201','META',1),
('1202','12','Hợp đồng lao động','/f/1202','META',2),
('1203','12','Phòng ban','/f/1203','META',3),
('1204','12','Chức vụ','/f/1204','META',4),
('1205','12','Xem thông tin nhạy cảm',NULL,'PERM',5),
('1206','12','Giấy tờ nhân sự','/f/1206','META',6),
('1301','13','Lịch làm việc','/f/1301','CUSTOM',1),
('1302','13','Giao việc','/f/1302','CUSTOM',2),
('1303','13','Việc của tôi','/f/1303','CUSTOM',3),
('1304','13','Xếp ca','/f/1304','CUSTOM',4),
('1401','14','Chuyến hàng','/f/1401','CUSTOM',1),
('1402','14','Đơn giá bốc xếp','/f/1402','META',2),
('1403','14','Tổng hợp tiền bốc xếp','/f/1403','CUSTOM',3),
('1404','14','Chi trả bốc xếp','/f/1404','CUSTOM',4),
('1405','14','Loại hàng','/f/1405','META',5),
('1501','15','Tải phiếu & bóc tách','/f/1501','CUSTOM',1),
('1502','15','Soát & xác nhận phiếu','/f/1502','CUSTOM',2),
('1503','15','Danh sách xe hàng','/f/1503','META',3),
('1504','15','Báo cáo xe hàng theo ngày','/f/1504','CUSTOM',4),
('1601','16','Tham số lương','/f/1601','META',1),
('1602','16','Phụ cấp & khấu trừ','/f/1602','META',2),
('1603','16','Bảng lương nháp','/f/1603','CUSTOM',3),
('1604','16','Phiếu lương','/f/1604','CUSTOM',4),
('1701','17','Mở hệ thống kho','/f/1701','LINK',1),
('1702','17','Đồng bộ phiếu nhập/xuất','/f/1702','CUSTOM',2);

-- +goose Down
DELETE FROM sys_feature; DELETE FROM sys_module;

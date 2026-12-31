# Hướng dẫn bán hàng (phân hệ 20)

Dùng cho nhiều ngành trên cùng một hệ thống: hạt nhựa, nước và tạp hóa, quán cà phê, quần áo, điện máy. Mỗi **điểm bán** bật những tính năng mình cần, phần còn lại không hiện ra.

Gõ mã màn (ví dụ `2004`) vào ô tìm ở góc trên để mở nhanh.

## Các màn

| Mã | Màn | Dùng để |
|---|---|---|
| 2009 | Thiết lập bán hàng | Tạo điểm bán, chọn mẫu ngành, bật tắt tính năng, khai bàn |
| 2003 | Sản phẩm | Khai hàng, giá niêm yết, đơn vị, cỡ màu, định lượng, combo |
| 2005 | Bảng giá và khuyến mãi | Giá đại lý, giá riêng từng khách, giá theo số lượng, khuyến mãi |
| 2010 | Đơn bán | Bán sỉ: báo giá, chốt đơn, giao nhiều đợt, thu tiền, trả hàng |
| 2004 | Bán tại quầy | Bán lẻ và quán: chọn hàng, quét mã, bàn, thu tiền |
| 2007 | Pha chế | Màn cho người pha: món nào chờ, món nào xong |
| 2006 | Hóa đơn và đổi trả | Xem, in lại hóa đơn quầy, nhận hàng trả |
| 2011 | Tra bảo hành | Tìm theo số seri, số hóa đơn, khách |
| 2002 | Công nợ khách hàng | Ai nợ bao nhiêu, thu tiền, hạn mức nợ, bảng giá của khách |
| 2008 | Báo cáo bán hàng | Doanh thu theo hàng, ngày, người bán, điểm bán, ca |
| 2001 | Phiếu xuất bán | Phiếu nhanh kiểu cũ, **không trừ tồn kho** |

Các màn 2004, 2006, 2007, 2011 lúc đầu bị ẩn. Chúng tự hiện khi có điểm bán bật tính năng tương ứng ở 2009. Nếu chưa thấy, tải lại trang.

## Làm một lần lúc đầu

1. **Kho (1717).** Tạo kho, mã để trống thì máy tự đặt. Kho nhỏ không cần chia kệ: hàng nhập được cất thẳng vào kho. Muốn quản theo chỗ thì thêm khu, kệ, lúc nào cũng được.
2. **Sản phẩm (2003).** Có ba cách:
   - **Thêm sản phẩm**: khai từng cái.
   - **Lấy từ kho**: chuyển mặt hàng kho đã có thành sản phẩm bán, sau đó điền giá.
   - **Nhập Excel**: tải file mẫu, điền rồi tải lên. Dòng sai được báo rõ số dòng và lý do.
   Ảnh hàng: chọn hoặc chụp ảnh, cắt và sửa rồi bấm **Dùng ảnh này**. Ảnh đã có thì bấm **Cắt, sửa** để chỉnh lại.
3. **Nhập hàng vào kho (1712).** Sản phẩm mới có tồn bằng 0. Lập phiếu nhập, chọn **Tồn đầu kỳ** nếu là hàng có sẵn. Nên ghi đơn giá nhập để báo cáo có giá vốn.
4. **Điểm bán (2009).** Có sẵn điểm bán "Bán sỉ" nhưng **chưa chọn kho**. Mở ra và chọn **Kho lấy hàng**, nếu không thì bán hàng sẽ không trừ tồn.
5. **Phân quyền (1002).** Xem mục Quyền ở cuối.

## Theo từng ngành

### Hạt nhựa, bán sỉ

**Khai báo**

- 2009: chọn mẫu **Hạt nhựa, bán sỉ**, chọn kho.
- 2003: loại **Hàng hóa**, đơn vị gốc `kg`. Bấm **Thêm đơn vị**: `bao` = 25 kg, `tấn` = 1.000 kg. Để trống giá của đơn vị thì máy tự nhân từ giá kg.
- 2005: tạo bảng giá "Đại lý", đặt giá theo mức số lượng, ví dụ từ 2.000 kg còn 23.000.
- 2002: bấm **Sửa** ở khách, đặt **Hạn mức nợ** và chọn **Bảng giá**.

**Bán**

1. Mở 2010, bấm **Tạo đơn**, chọn khách, **Thêm hàng**. Giá tự lấy theo khách và số lượng.
2. **Lưu báo giá** nếu khách chưa chốt, hoặc **Chốt đơn** nếu đã chốt. Đơn đã chốt giữ hàng trong kho, người khác không bán mất phần đó.
3. Nếu đơn làm khách vượt hạn mức nợ, đơn nằm ở **Chờ duyệt nợ** cho tới khi người có quyền Duyệt bấm **Duyệt**.
4. Bấm **Giao hàng**, sửa số lượng nếu chỉ giao một phần. Mỗi đợt giao mới trừ kho và cộng vào công nợ.
5. Khách không lấy nốt thì bấm **Không giao phần còn lại**.
6. **Thu tiền** ngay trong đơn, hoặc thu gộp nhiều đơn ở 2002.

### Nước, tạp hóa

- 2009: mẫu **Nước, tạp hóa**.
- 2003: đơn vị gốc `chai`, thêm `lốc` = 6 và `thùng` = 24. Mỗi đơn vị có thể có mã vạch và giá riêng.
- Hàng có hạn dùng: chọn theo dõi theo lô. Khi bán, máy tự lấy lô gần hết hạn trước.
- Bán ở 2004: bấm **Mở ca**, đếm tiền lẻ trong két. Quét mã vạch bằng súng quét hoặc bấm nút máy ảnh, rồi bấm **Thu tiền**.
- Bán nhiều món thành bộ: tạo sản phẩm loại **Combo**. Kho trừ từng món bên trong.

### Quán cà phê

**Khai báo**

- 2009: mẫu **Quán cà phê**. Ở mục Bàn, gõ khu vực và số bàn rồi bấm thêm cả loạt.
- 2009, mục **Nhóm hàng bán ở đây**: chọn nhóm đồ uống để quán không thấy hạt nhựa. Muốn vậy thì mỗi món ở 2003 phải có **Nhóm hàng**.
- 2003: loại **Món pha chế**. Thêm nguyên liệu, ví dụ sữa 60 ml, cà phê 18 g. Thêm tùy chọn: cỡ ly, đường, đá, topping, kèm số tiền cộng thêm.
- Nguyên liệu là mặt hàng kho, nhập ở 1712 như hàng khác.

**Bán**

1. Mở 2004, chạm vào bàn. Khách mang về thì chọn **Đơn mới**.
2. Chọn món, cỡ, ghi chú, rồi **Gửi pha chế**.
3. Người pha mở 2007 trên máy tính bảng hay điện thoại khác, chạm vào món khi làm xong. Đơn chờ từ 10 phút đổi màu đỏ. Chạm nhầm thì vào **Vừa xong** để làm lại.
4. Khách gọi thêm: mở lại bàn, chọn món, gửi tiếp. Món đã gửi bị khóa; muốn bớt phải ghi lý do.
5. Đổi bàn hoặc ngồi chung: **Chuyển, gộp bàn**.
6. **Thu tiền**. Nguyên liệu trừ kho lúc thu tiền.

Màu bàn: trắng là trống, xanh dương là đang gọi, vàng là chờ pha, xanh lá là đã ra món.

### Quần áo

- 2009: mẫu **Quần áo**.
- 2003: gõ màu `Trắng, Đen` và cỡ `S, M, L`, bấm **Tạo các loại**. Mỗi loại có tồn và mã vạch riêng, giá khác nhau thì sửa ở từng dòng.
- Bán ở 2004: chọn áo rồi chọn cỡ, màu. Loại hết hàng được báo rõ.
- Khách đổi trả: mở hóa đơn ở 2006, bấm **Trả hàng**, nhập số lượng và lý do. Đổi cỡ thì trả cái cũ rồi bán cái mới.
- Tích điểm: đặt ở 2009 mua bao nhiêu được 1 điểm, 1 điểm giảm bao nhiêu. Chọn khách lúc thu tiền thì mới tích.

### Hàng có bảo hành

- 2009: bật **Số seri, bảo hành**.
- 2003: chọn theo dõi theo số seri, điền số tháng bảo hành. Nhập kho kèm số seri.
- Khi bán phải chọn đúng số seri. Tra lại ở 2011.

## Thu tiền tại quầy

- **Tiền mặt**: gõ số khách đưa, máy tính tiền thối. Để trống nghĩa là khách đưa vừa đủ.
- **Chuyển khoản**: thu ngân tự kiểm tra tiền đã vào. Hệ thống không nối với ngân hàng.
- **Cả hai**: gõ phần tiền mặt, phần còn lại là chuyển khoản.
- **Ghi nợ**: có khi điểm bán bật bán nợ, và phải chọn khách.
- Khuyến mãi có lợi nhất được chọn sẵn. Có thể đổi hoặc bỏ. Mỗi đơn dùng một khuyến mãi.
- Bán dở có khách khác tới: bấm **Treo đơn**, xong quay lại lấy ở **Đơn treo**.

**Đóng ca**: bấm nút ca ở góc trên, đếm tiền trong két, gõ vào. Lệch thì phải ghi lý do. Xem lại ở 2008, mục Ca bán.

## Máy tính giá thế nào

Theo thứ tự: giá riêng của khách, giá theo bảng giá của khách, rồi giá niêm yết ở 2003. Có nhiều mức số lượng thì lấy mức phù hợp với số đang mua. Ở 2005 có ô **Thử giá** để xem khách nào mua bao nhiêu thì ra giá nào.

Sửa giá lúc bán chỉ được khi sản phẩm bật cho sửa giá, hoặc người bán có quyền Duyệt.

## Trả hàng và công nợ

- Hàng còn tốt thì để nhập lại kho; hàng hỏng thì tắt mục đó.
- Tiền trả lại: tiền mặt, chuyển khoản hoặc trừ vào nợ. Tiền trả ra không vượt quá số khách đã trả; phần còn lại tự trừ vào nợ.
- Công nợ ở 2002 gồm phiếu 2001, đơn 2010 đã giao và hóa đơn quầy bán nợ. Đơn đã chốt mà chưa giao thì chưa tính nợ.

## Quyền

Quyền có sẵn, sửa được ở 1002. Thẻ **Theo nhóm** sửa quyền của cả vai trò, gán cho nhiều người hoặc cả phòng ban. Thẻ **Từng người** cho thêm hoặc chặn riêng một người:

| Vai trò | Được làm |
|---|---|
| ADMIN | Tất cả |
| ACCOUNTANT | Các màn bán hàng, gồm giá và báo cáo; trừ Pha chế và Thiết lập bán hàng |
| SALES | Lập đơn, bán tại quầy, đổi trả, pha chế. Không sửa sản phẩm, giá, thiết lập; không xem báo cáo |

Quyền **Duyệt** ở 2010 dùng để duyệt đơn vượt hạn mức nợ. Quyền **Duyệt** ở 2004 dùng để giảm giá tay, sửa giá và bán nợ vượt hạn mức.

## Khi web ngừng

1. **Hằng ngày:** vào 1010 › **Tải sổ mới**, cất trên máy ở quầy. Web ngừng rồi thì không tải được nữa.
2. **Web ngừng:** mở sổ, điền tên quầy ở trang Hướng dẫn, ghi vào các trang màu xanh. Trang Bán hàng nên ghi giờ (Ctrl + Shift + ;) để máy nhận ra hóa đơn trùng.
3. **Web chạy lại:** vào 1010 › **Chọn sổ để nạp**. Máy cho xem trước từng dòng, chưa ghi gì.
4. **Nghi trùng:** hóa đơn web đã kịp lưu trước lúc treo mà bạn ghi lại vào sổ sẽ hiện ở đây. Đúng là trùng thì để yên. Là hai lần bán khác nhau thì chọn **Vẫn nạp**.
5. Bấm **Nạp**. Dòng lỗi thì sửa trong sổ rồi nạp lại cả file, dòng đã nạp không bị ghi lần hai.

## Hay gặp

| Hiện tượng | Cách xử lý |
|---|---|
| Bán mà tồn không giảm | Điểm bán chưa chọn kho (2009), hoặc đang dùng phiếu 2001 |
| Báo kho không đủ hàng | Nhập hàng ở 1712, hoặc xem hàng đang bị đơn khác giữ ở 2010 |
| Không thấy sản phẩm ở quầy | Nhóm hàng của sản phẩm không nằm trong nhóm điểm bán được bán |
| Không thấy màn 2004 hay 2007 | Bật tính năng ở 2009 rồi tải lại trang; kiểm tra quyền |
| Màn hình báo đơn vừa được máy khác sửa | Hai người cùng mở một đơn. Bản mới nhất đã được tải lại, kiểm tra rồi làm tiếp |
| Báo cáo ghi thiếu giá vốn | Phiếu nhập kho không ghi đơn giá |
| Không sửa được phiếu xuất kho ở 1713 | Phiếu do đơn bán tạo ra. Sửa bằng cách trả hàng trên đơn |

## Chưa có

- **Hóa đơn điện tử**: hệ thống chưa phát hành. Phát hành ở phần mềm của nhà cung cấp, rồi bấm **Ghi số** trong đơn để lưu số hóa đơn. Hóa đơn in từ 2004 không phải hóa đơn thuế.
- **Bán khi mất mạng**: chưa được, phải có mạng.
- **Nối ngân hàng, máy cà thẻ, sàn thương mại điện tử**: chưa có.

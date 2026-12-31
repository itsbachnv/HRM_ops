"""Dựng file mẫu của sổ Excel dự phòng (màn 1010): backend/internal/system/so-du-phong.xlsx.
App mở mẫu này, điền danh mục mới nhất (hàng bán, tồn kho, khách, nhân viên) rồi cho tải về.
Chạy lại khi muốn đổi bố cục (cần pip install openpyxl):  python3 scripts/so-du-phong-mau.py
Tên trang và thứ tự cột các trang "DM", "Tồn kho" khớp với backend/internal/system/book.go, đổi thì đổi cả hai."""
from pathlib import Path
from openpyxl import Workbook
from openpyxl.formatting.rule import FormulaRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Protection, Side
from openpyxl.utils import get_column_letter as L
from openpyxl.workbook.defined_name import DefinedName
from openpyxl.worksheet.datavalidation import DataValidation

OUT = Path(__file__).resolve().parent.parent / 'backend/internal/system/so-du-phong.xlsx'
HEAD, FIRST, LAST = 4, 5, 1004  # hàng tiêu đề, 1000 dòng ghi
F = 'Arial'
BLUE, GREY, SOFT, YEL = '1F4E9E', '7A8494', 'F1F3F6', 'FFF6CC'
fill = lambda c: PatternFill('solid', start_color=c)
line = Border(*[Side(style='thin', color='D5DAE1')] * 4)
DATE, MONEY, QTY, TIME = 'dd/mm/yyyy', '#,##0;-#,##0;0', 'General', 'hh:mm'

wb = Workbook()
wb.calculation.fullCalcOnLoad = True

def page(name, title, hint, tab):
    ws = wb.create_sheet(name)
    ws.sheet_view.showGridLines = False
    ws.sheet_properties.tabColor = tab
    ws['A1'] = title; ws['A1'].font = Font(name=F, size=16, bold=True, color=BLUE)
    ws['A2'] = hint; ws['A2'].font = Font(name=F, size=10, color='5A6473')
    return ws

def lock(ws):
    p = ws.protection
    p.sheet = True; p.formatColumns = p.formatCells = p.formatRows = p.autoFilter = False  # không cho sắp xếp, chèn, xóa dòng: web nhận dòng theo số thứ tự

def names(n, ref): wb.defined_names[n] = DefinedName(n, attr_text=ref)

def entry(name, title, hint, cols):
    """cols: (tiêu đề, rộng, kiểu số, danh sách chọn | công thức '=…' | None)"""
    ws = page(name, title, hint, '2F75D6')
    for i, (h, w, fmt, src) in enumerate(cols, 1):
        auto = isinstance(src, str) and src.startswith('=')
        c = ws.cell(HEAD, i, h); c.font = Font(name=F, size=10, bold=True, color='FFFFFF'); c.fill = fill(GREY if auto else BLUE)
        c.alignment = Alignment(wrap_text=True, vertical='center', horizontal='center'); c.border = line
        ws.column_dimensions[L(i)].width = w
        for r in range(FIRST, LAST + 1):
            x = ws.cell(r, i); x.font = Font(name=F, size=10, color='5A6473' if auto else '000000'); x.border = line; x.protection = Protection(locked=auto)
            if fmt: x.number_format = fmt
            if auto: x.value = src.replace('#', str(r)); x.fill = fill(SOFT)
        rng = f'{L(i)}{FIRST}:{L(i)}{LAST}'
        if src and not auto:
            strict = isinstance(src, tuple)
            dv = DataValidation(type='list', formula1='"' + ','.join(src) + '"' if strict else '=' + src, allow_blank=True, showErrorMessage=strict)
            dv.error = 'Chọn một mục trong danh sách.'; dv.errorTitle = 'Không đúng danh sách'
            ws.add_data_validation(dv); dv.add(rng)
        elif fmt == DATE:
            dv = DataValidation(type='date', operator='greaterThan', formula1='43831', allow_blank=True, showErrorMessage=True, error='Nhập ngày dạng 31/12/2026.', errorTitle='Sai ngày')
            ws.add_data_validation(dv); dv.add(rng)
        elif not auto and fmt in (MONEY, QTY):
            dv = DataValidation(type='decimal', operator='greaterThanOrEqual', formula1='0', allow_blank=True, showErrorMessage=True, error='Chỉ nhập số, không âm.', errorTitle='Sai số')
            ws.add_data_validation(dv); dv.add(rng)
        if h == 'Kiểm tra':
            ws.conditional_formatting.add(rng, FormulaRule(formula=[f'AND({L(i)}{FIRST}<>"",{L(i)}{FIRST}<>"OK")'], fill=fill('FBD5D0'), font=Font(color='A3221A', bold=True)))
            ws.conditional_formatting.add(rng, FormulaRule(formula=[f'{L(i)}{FIRST}="OK"'], font=Font(color='137A4B', bold=True)))
    ws.row_dimensions[HEAD].height = 32
    ws.freeze_panes = ws.cell(FIRST, 2)
    ws.auto_filter.ref = f'A{HEAD}:{L(len(cols))}{LAST}'
    ws.page_setup.orientation = 'landscape'; ws.page_setup.fitToWidth, ws.page_setup.fitToHeight = 1, 0; ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.print_title_rows = f'{HEAD}:{HEAD}'
    lock(ws)
    return ws

def lookup(cell, prefix, want):
    """Chọn trong danh sách, hoặc gõ tay đúng mã, đều ra."""
    return f'=IF({cell}="","",IFERROR(INDEX({prefix}_{want},MATCH({cell},{prefix}_Nhan,0)),IFERROR(INDEX({prefix}_{want},MATCH({cell},{prefix}_Ma,0)),"?")))'

wb.remove(wb.active)
guide = page('Hướng dẫn', 'Sổ ghi tạm khi web ngừng', '', '137A4B')
total = page('Tổng hợp', 'Tổng hợp số ghi trong sổ', 'Tự tính từ các trang ghi. Đổi khoảng ngày ở hai ô vàng nếu cần.', '137A4B')
PAY = ('Tiền mặt', 'Chuyển khoản')
entry('Bán hàng', 'Bán hàng', 'Mỗi món một dòng, cùng hóa đơn thì ghi cùng số. Ghi giờ (Ctrl + Shift + ;) để web nhận ra hóa đơn trùng. Ly lớn, topping, giá thỏa thuận: ghi giá thật vào cột "Giá khác".', [
    ('Ngày', 12, DATE, None), ('Giờ', 8, TIME, None), ('Số hóa đơn', 12, '@', None), ('Điểm bán', 20, None, 'DS_DiemBan'), ('Khách', 26, None, 'DS_Khach'), ('Hàng bán', 38, None, 'DS_HangBan'),
    ('Mã hàng', 14, None, lookup('F#', 'HB', 'Ma')), ('ĐVT', 8, None, lookup('F#', 'HB', 'DVT')), ('Số lượng', 10, QTY, None), ('Giá niêm yết', 13, MONEY, lookup('F#', 'HB', 'Gia')),
    ('Giá khác', 13, MONEY, None), ('Giảm tiền', 12, MONEY, None), ('Thành tiền', 14, MONEY, '=IF(OR(F#="",I#=""),"",ROUND(I#*IF(K#<>"",K#,N(J#))-N(L#),0))'),
    ('Thanh toán', 14, None, (*PAY, 'Ghi nợ')), ('Ghi chú', 26, None, None),
    ('Kiểm tra', 16, None, '=IF(COUNTA(A#:F#,I#,K#:L#,N#)=0,"",IF(A#="","Thiếu ngày",IF(F#="","Thiếu hàng",IF(G#="?","Sai mã hàng",IF(N(I#)<=0,"Thiếu số lượng",IF(N#="","Thiếu thanh toán",IF(AND(N#="Ghi nợ",E#=""),"Thiếu khách nợ","OK")))))))'),
    ('Đã nhập tay', 11, None, ('x',))])
entry('Nhập xuất kho', 'Nhập xuất kho', 'Hàng đã ghi ở trang Bán hàng thì không ghi xuất ở đây nữa. Chuyển kho thì chờ web chạy lại rồi lập ở 1714.', [
    ('Ngày', 12, DATE, None), ('Loại', 11, None, ('Nhập', 'Xuất')), ('Số phiếu', 12, '@', None), ('Kho', 22, None, 'DS_Kho'), ('Hàng', 38, None, 'DS_HangKho'),
    ('Mã hàng', 14, None, lookup('E#', 'TK', 'Ma')), ('ĐVT', 8, None, lookup('E#', 'TK', 'DVT')), ('Số lượng', 11, QTY, None), ('Đơn giá', 13, MONEY, None),
    ('Thành tiền', 14, MONEY, '=IF(OR(H#="",I#=""),"",ROUND(H#*I#,0))'), ('Số lô', 14, '@', None), ('Hạn dùng', 12, DATE, None), ('Nhà cung cấp / nơi nhận', 26, None, None), ('Ghi chú', 24, None, None),
    ('Kiểm tra', 16, None, '=IF(COUNTA(A#:E#,H#:I#,K#:M#)=0,"",IF(A#="","Thiếu ngày",IF(B#="","Thiếu loại",IF(D#="","Thiếu kho",IF(E#="","Thiếu hàng",IF(F#="?","Sai mã hàng",IF(N(H#)<=0,"Thiếu số lượng",IF(AND(B#="Nhập",K#="",IFERROR(INDEX(TK_Lo,MATCH(F#,TK_Ma,0)),"")="Lô"),"Thiếu số lô","OK"))))))))'),
    ('Đã nhập tay', 11, None, ('x',))])
entry('Chấm công', 'Chấm công', 'Giờ ghi dạng 8:00, 17:30. Ca qua đêm vẫn tính đúng số giờ. Số giờ chưa trừ giờ nghỉ giữa ca.', [
    ('Ngày', 12, DATE, None), ('Nhân viên', 34, None, 'DS_NhanVien'), ('Mã NV', 12, None, lookup('B#', 'NV', 'Ma')), ('Phòng ban', 22, None, lookup('B#', 'NV', 'Phong')),
    ('Giờ vào', 10, TIME, None), ('Giờ ra', 10, TIME, None), ('Số giờ', 9, '0.00', '=IF(OR(E#="",F#=""),"",ROUND(MOD(F#-E#,1)*24,2))'), ('Trạng thái', 14, None, ('Có mặt', 'Nửa ngày', 'Nghỉ phép', 'Vắng')), ('Ghi chú', 30, None, None),
    ('Kiểm tra', 16, None, '=IF(COUNTA(A#:B#,E#:F#,H#)=0,"",IF(A#="","Thiếu ngày",IF(B#="","Thiếu nhân viên",IF(C#="?","Sai mã NV",IF(H#="","Thiếu trạng thái","OK")))))'),
    ('Đã nhập tay', 11, None, ('x',))])
entry('Bốc xếp', 'Bốc xếp, xe hàng', 'Bỏ trống đơn giá thì web lấy theo bảng giá (xem trang DM Khác). Thành tiền ở đây chỉ tính khi có đơn giá.', [
    ('Ngày', 12, DATE, None), ('Chiều', 10, None, ('Nhập', 'Xuất')), ('Biển số xe', 14, '@', None), ('Lái xe', 20, None, None), ('Loại hàng', 22, None, 'DS_LoaiHang'), ('Số lượng', 11, QTY, None), ('ĐVT', 10, None, ('Tấn', 'Kiện', 'Chuyến')),
    ('Đơn giá', 13, MONEY, None), ('Thành tiền', 14, MONEY, '=IF(OR(F#="",H#=""),"",ROUND(F#*H#,0))'), ('Người bốc (mã hoặc tên, cách nhau dấu phẩy)', 40, None, None), ('Cách trả', 13, None, ('Tiền mặt', 'Vào lương')), ('Ghi chú', 24, None, None),
    ('Kiểm tra', 16, None, '=IF(COUNTA(A#:F#,H#,J#:K#)=0,"",IF(A#="","Thiếu ngày",IF(C#="","Thiếu biển số",IF(N(F#)<=0,"Thiếu số lượng",IF(G#="","Thiếu ĐVT",IF(J#="","Thiếu người bốc",IF(K#="","Thiếu cách trả","OK")))))))'),
    ('Đã nhập tay', 11, None, ('x',))])
entry('Thu chi', 'Thu chi khác', 'Khách trả nợ, nhập quỹ, chi mua lặt vặt… Tiền của hóa đơn bán và tiền bốc xếp đã ghi ở trang kia thì không ghi lại.', [
    ('Ngày', 12, DATE, None), ('Loại', 9, None, ('Thu', 'Chi')), ('Nội dung', 36, None, None), ('Khách / đối tác', 28, None, 'DS_Khach'), ('Số tiền', 14, MONEY, None), ('Hình thức', 14, None, PAY), ('Người thu, chi', 20, None, None), ('Ghi chú', 26, None, None),
    ('Kiểm tra', 16, None, '=IF(COUNTA(A#:H#)=0,"",IF(A#="","Thiếu ngày",IF(B#="","Thiếu loại",IF(N(E#)<=0,"Thiếu số tiền",IF(F#="","Thiếu hình thức","OK")))))'),
    ('Đã nhập tay', 11, None, ('x',))])

def master(name, title, hint, cols):
    ws = page(name, title, hint, GREY)
    for i, (h, w) in enumerate(cols, 1):
        c = ws.cell(HEAD, i, h); c.font = Font(name=F, size=10, bold=True, color='FFFFFF'); c.fill = fill(GREY); c.border = line
        c.alignment = Alignment(wrap_text=True, vertical='center', horizontal='center'); ws.column_dimensions[L(i)].width = w
    ws.row_dimensions[HEAD].height = 32; ws.freeze_panes = ws.cell(FIRST, 2)
    ws.auto_filter.ref = f'A{HEAD}:{L(len(cols))}{LAST}'
    lock(ws); return ws
END = 5004
master('Tồn kho', 'Tồn kho tạm tính', 'Tồn lúc tải + nhập − xuất − đã bán (món pha chế trừ theo định lượng). Tính gộp mọi kho.', [('Hàng', 40), ('Mã', 15), ('Tên hàng', 30), ('Nhóm', 18), ('ĐVT', 8), ('Tồn lúc tải', 13), ('Nhập', 12), ('Xuất', 12), ('Đã bán', 12), ('Còn tạm tính', 14), ('Tối thiểu', 12), ('Báo', 14), ('Theo dõi', 10)])
master('DM Hàng bán', 'Hàng bán', 'Lấy từ web lúc tải sổ. Hai cột cuối tự cộng từ trang Bán hàng.', [('Hàng', 44), ('Mã', 15), ('Tên', 34), ('Nhóm', 18), ('ĐVT', 8), ('Giá bán', 13), ('Đã bán', 12), ('Doanh thu', 15)])
master('DM Khách', 'Khách hàng và công nợ tạm tính', 'Còn nợ = nợ lúc tải + bán ghi nợ − tiền thu của khách ở trang Thu chi.', [('Khách', 38), ('Tên', 30), ('Điện thoại', 15), ('Nợ lúc tải', 15), ('Bán ghi nợ', 15), ('Đã thu', 15), ('Còn nợ', 15)])
master('DM Nhân viên', 'Nhân viên', 'Lấy từ web lúc tải sổ.', [('Nhân viên', 36), ('Mã', 14), ('Họ tên', 28), ('Phòng ban', 24)])
master('DM Định lượng', 'Bán một đơn vị thì trừ kho bao nhiêu', 'Dùng để tính cột Đã bán ở trang Tồn kho.', [('Mã hàng bán', 16), ('Mã hàng kho', 16), ('Trừ kho cho 1', 14), ('Đã trừ', 14)])
master('DM Khác', 'Danh sách dùng chung', 'Lấy từ web lúc tải sổ.', [('Kho', 28), ('Điểm bán', 28), ('Loại hàng xe', 24), ('Đơn giá bốc xếp: loại hàng', 28), ('Chiều', 10), ('ĐVT', 10), ('Đơn giá', 14)])

for pre, ws, m in [('HB', 'DM Hàng bán', dict(Nhan='A', Ma='B', DVT='E', Gia='F')), ('TK', 'Tồn kho', dict(Nhan='A', Ma='B', DVT='E', Lo='M')), ('NV', 'DM Nhân viên', dict(Nhan='A', Ma='B', Phong='D'))]:
    for k, c in m.items(): names(f'{pre}_{k}', f"'{ws}'!${c}${FIRST}:${c}${END}")
for n, ws, c in [('DS_HangBan', 'DM Hàng bán', 'A'), ('DS_HangKho', 'Tồn kho', 'A'), ('DS_NhanVien', 'DM Nhân viên', 'A'), ('DS_Khach', 'DM Khách', 'A'), ('DS_Kho', 'DM Khác', 'A'), ('DS_DiemBan', 'DM Khác', 'B'), ('DS_LoaiHang', 'DM Khác', 'C')]:
    names(n, f"OFFSET('{ws}'!${c}${FIRST},0,0,MAX(1,COUNTA('{ws}'!${c}${FIRST}:${c}${END})),1)")

# ===== Tổng hợp =====
R = lambda ws, c: f"'{ws}'!${c}${FIRST}:${c}${LAST}"
BH, NX, CC, BX, TC = 'Bán hàng', 'Nhập xuất kho', 'Chấm công', 'Bốc xếp', 'Thu chi'
ALL = ','.join(R(w, 'A') for w in (BH, NX, CC, BX, TC))
t = total
for c, w in zip('ABCDEFGHIJ', (34, 17, 17, 17, 17, 17, 17, 17, 17, 17)): t.column_dimensions[c].width = w
def put(c, v, fmt=None, b=False, bg=None, color='000000', al=None):
    x = t[c]; x.value = v; x.font = Font(name=F, size=10, bold=b, color=color); x.border = line
    if fmt: x.number_format = fmt
    if bg: x.fill = fill(bg)
    if al: x.alignment = Alignment(horizontal=al, vertical='center', wrap_text=True)
def heads(row, hs):
    for i, h in enumerate(hs, 1): put(f'{L(i)}{row}', h, b=True, bg=BLUE, color='FFFFFF', al='center')
put('A4', 'Từ ngày', b=True); put('B4', f'=IF(COUNT({ALL})=0,TODAY(),MIN({ALL}))', DATE, True, YEL)
put('A5', 'Đến ngày', b=True); put('B5', f'=IF(COUNT({ALL})=0,TODAY(),MAX({ALL}))', DATE, True, YEL)
for c in ('B4', 'B5'): t[c].protection = Protection(locked=False)
def s(ws, col, *cond, a='$B$4', b='$B$5'):
    ex = ''.join(f',{R(ws, c)},"{v}"' for c, v in cond)
    return f'SUMIFS({R(ws, col)},{R(ws, "A")},">="&{a},{R(ws, "A")},"<="&{b}{ex})'
def n(ws, *cond, a='$B$4', b='$B$5'):
    ex = ''.join(f',{R(ws, c)},"{v}"' for c, v in cond)
    return f'COUNTIFS({R(ws, "A")},">="&{a},{R(ws, "A")},"<="&{b}{ex})'
heads(7, ['Trong khoảng ngày', 'Số tiền'])
kpi = [('Doanh thu bán hàng', '=' + s(BH, 'M')), ('   Thu tiền mặt', '=' + s(BH, 'M', ('N', 'Tiền mặt'))), ('   Thu chuyển khoản', '=' + s(BH, 'M', ('N', 'Chuyển khoản'))), ('   Ghi nợ', '=' + s(BH, 'M', ('N', 'Ghi nợ'))),
       ('Tiền hàng nhập kho', '=' + s(NX, 'J', ('B', 'Nhập'))), ('Tiền bốc xếp', '=' + s(BX, 'I')), ('Thu khác', '=' + s(TC, 'E', ('B', 'Thu'))), ('Chi khác', '=' + s(TC, 'E', ('B', 'Chi'))),
       ('Tiền mặt tăng giảm', f"=B9+{s(TC, 'E', ('B', 'Thu'), ('F', 'Tiền mặt'))}-{s(TC, 'E', ('B', 'Chi'), ('F', 'Tiền mặt'))}-{s(BX, 'I', ('K', 'Tiền mặt'))}")]
for i, (k, v) in enumerate(kpi):
    big = not k.startswith(' '); put(f'A{8 + i}', k, b=big); put(f'B{8 + i}', v, MONEY, big)
t['C16'] = 'Bán thu tiền mặt + thu khác − chi khác − bốc xếp trả tiền mặt'; t['C16'].font = Font(name=F, size=9, italic=True, color='5A6473')
put('D7', 'Trang ghi', b=True, bg=BLUE, color='FFFFFF', al='center')
for c, h in zip('EFG', ('Số dòng', 'Dòng cần sửa', 'Chờ nạp lên web')): put(f'{c}7', h, b=True, bg=BLUE, color='FFFFFF', al='center')
for i, (ws, k, d) in enumerate([(BH, 'P', 'Q'), (NX, 'O', 'P'), (CC, 'J', 'K'), (BX, 'M', 'N'), (TC, 'I', 'J')]):
    r = 8 + i; full = f'SUMPRODUCT(--({R(ws, k)}<>""))'
    put(f'D{r}', ws); put(f'E{r}', '=' + full, '#,##0'); put(f'F{r}', f'={full}-COUNTIF({R(ws, k)},"OK")', '#,##0'); put(f'G{r}', f'=SUMPRODUCT(--({R(ws, k)}<>""),--({R(ws, d)}=""))', '#,##0')
put('D13', 'Tổng', b=True)
for c in 'EFG': put(f'{c}13', f'=SUM({c}8:{c}12)', '#,##0', True)
t.conditional_formatting.add('F8:F13', FormulaRule(formula=['F8>0'], fill=fill('FBD5D0'), font=Font(color='A3221A', bold=True)))
t.conditional_formatting.add('G8:G13', FormulaRule(formula=['G8>0'], fill=fill('FFEDC2')))
heads(19, ['Từng ngày', 'Doanh thu', 'Tiền mặt', 'Chuyển khoản', 'Ghi nợ', 'Tiền nhập kho', 'Bốc xếp', 'Thu khác', 'Chi khác', 'Người có mặt'])
for i in range(31):
    r = 20 + i; d = f'$A{r}'
    put(f'A{r}', '=$B$4' if i == 0 else f'=IF(A{r - 1}="","",IF(A{r - 1}+1>$B$5,"",A{r - 1}+1))', DATE, al='left')
    fs = [s(BH, 'M', a=d, b=d)] + [s(BH, 'M', ('N', m), a=d, b=d) for m in ('Tiền mặt', 'Chuyển khoản', 'Ghi nợ')] + [s(NX, 'J', ('B', 'Nhập'), a=d, b=d), s(BX, 'I', a=d, b=d), s(TC, 'E', ('B', 'Thu'), a=d, b=d), s(TC, 'E', ('B', 'Chi'), a=d, b=d),
          n(CC, ('H', 'Có mặt'), a=d, b=d) + '+' + n(CC, ('H', 'Nửa ngày'), a=d, b=d)]
    for c, x in zip('BCDEFGHIJ', fs): put(f'{c}{r}', f'=IF({d}="","",{x})', '#,##0' if c == 'J' else MONEY)
put('A51', 'Cộng', b=True, bg=SOFT)
for c in 'BCDEFGHIJ': put(f'{c}51', f'=SUM({c}20:{c}50)', '#,##0' if c == 'J' else MONEY, True, SOFT)
t.freeze_panes = 'A4'; lock(t)
t['A52'] = 'Bảng từng ngày chứa tối đa 31 ngày tính từ ô Từ ngày.'; t['A52'].font = Font(name=F, size=9, italic=True, color='5A6473')

# ===== Hướng dẫn =====
g = guide
g.column_dimensions['A'].width = 26
for c, w in zip('BCDEFGHI', (13, 13, 22, 24, 36, 11, 13, 16)): g.column_dimensions[c].width = w
def txt(r, a, b='', bold=False, bg=None):
    x = g.cell(r, 1, a); x.font = Font(name=F, size=11, bold=True, color=BLUE if bold else '000000'); x.alignment = Alignment(vertical='top', wrap_text=True)
    y = g.cell(r, 2, b); y.font = Font(name=F, size=11); y.alignment = Alignment(vertical='top', wrap_text=True)
    if b: g.merge_cells(start_row=r, start_column=2, end_row=r, end_column=9); g.row_dimensions[r].height = 15.5 * (1 + len(b) // 125)
    if bg: x.fill = fill(bg)
g['A2'] = 'Dữ liệu lấy từ web lúc:'; g['A2'].font = Font(name=F, size=11, bold=True)
g['B2'] = '(tải từ màn 1010 để có danh mục mới nhất)'; g['B2'].font = Font(name=F, size=11, bold=True, color='A3221A')
g['A3'] = 'Quầy, người ghi:'; g['A3'].font = Font(name=F, size=11, bold=True)
g['B3'].fill = fill(YEL); g['B3'].border = line; g['B3'].font = Font(name=F, size=11); g.merge_cells('B3:D3')
g['E3'] = 'Bắt buộc khác nhau nếu nhiều quầy cùng ghi trên các bản của một sổ.'; g['E3'].font = Font(name=F, size=10, italic=True, color='5A6473')
rows = [('Khi web ngừng', '', True), ('1. Mở sổ này', 'Lưu một bản mới, thêm ngày vào tên file. Mỗi lúc chỉ một người ghi trên một bản; nhiều quầy thì mỗi quầy một bản, điền tên quầy vào ô vàng.', False),
        ('2. Ghi vào trang xanh', 'Bán hàng, Nhập xuất kho, Chấm công, Bốc xếp, Thu chi. Ô có mũi tên thì chọn trong danh sách, hoặc gõ đúng mã.', False),
        ('3. Nhìn cột Kiểm tra', 'OK là đủ. Ô đỏ nói rõ dòng đó thiếu gì. Dòng chưa OK vẫn có thể đã cộng vào tổng.', False),
        ('4. Xem số', 'Trang Tổng hợp có doanh thu, tiền mặt, công nợ theo ngày. Trang Tồn kho cho biết hàng còn lại tạm tính.', False),
        ('Khi web chạy lại', '', True), ('5. Nạp sổ lên web', 'Mở màn 1010, chọn file này, xem trước rồi bấm Nạp. Web tự lập hóa đơn, trừ kho, ghi nợ, lập phiếu kho, chấm công, chuyến bốc xếp. Nạp lại cùng một sổ không bị ghi hai lần. Chứng từ giống cái đã có trên web thì máy giữ lại, hỏi bạn trước khi nạp.', False),
        ('6. Dòng đã nhập tay', 'Dòng nào bạn đã tự nhập trên web thì chọn x ở cột Đã nhập tay, máy sẽ bỏ qua dòng đó.', False),
        ('7. Dòng báo lỗi', 'Sửa trong sổ rồi nạp lại, chỉ dòng chưa nạp được mới chạy. Dòng đã nạp rồi thì sửa trên web, không sửa trong sổ.', False),
        ('Thu chi', 'Chỉ dòng Thu có khách được nạp (thành phiếu thu nợ ở 2002). Web chưa có sổ quỹ, nên các khoản thu chi khác giữ lại trong sổ này.', False),
        ('Quy ước màu', '', True)]
r = 5
for a, b, h in rows: txt(r, a, b, h); r += 1
for lab, bg, ex in [('Tiêu đề xanh', BLUE, 'Cột bạn ghi.'), ('Tiêu đề xám', GREY, 'Cột tự tính, đã khóa để tránh xóa nhầm. Cần sửa thì mở khóa ở thẻ Xem lại, không có mật khẩu.'), ('Ô vàng', YEL, 'Đổi được: tên quầy ở trang này, khoảng ngày ở trang Tổng hợp.')]:
    txt(r, lab, ex, bg=bg); g.cell(r, 1).font = Font(name=F, size=11, bold=True, color='000000' if bg == YEL else 'FFFFFF'); r += 1
r += 1; txt(r, 'Ví dụ một dòng bán hàng', '', True); r += 1
for i, (h, v, fm) in enumerate([('Ngày', '31/12/2026', None), ('Số hóa đơn', 'T-001', None), ('Điểm bán', 'Quán cà phê số 1', None), ('Khách', '(bỏ trống: khách lẻ)', None), ('Hàng bán', 'CF02 · Cà phê sữa đá', None), ('Số lượng', 2, QTY), ('Giá khác', 35000, MONEY), ('Thanh toán', 'Tiền mặt', None)], 2):
    a = g.cell(r, i, h); a.font = Font(name=F, size=10, bold=True, color='FFFFFF'); a.fill = fill(BLUE); a.border = line; a.alignment = Alignment(horizontal='center')
    b = g.cell(r + 1, i, v); b.font = Font(name=F, size=10); b.border = line
    if fm: b.number_format = fm
r += 3; txt(r, 'Cần biết', '', True); r += 1
txt(r, 'Số liệu tạm tính', 'Tồn kho và công nợ tính từ số lúc tải sổ, nên tải bản mới mỗi ngày. Hàng nhiều đơn vị (bao, thùng) thì ghi theo đơn vị gốc trong cột ĐVT.'); r += 1
txt(r, 'Giữ kín', 'Sổ có tên, số điện thoại và công nợ của khách. Chỉ gửi cho người cần ghi.')
g.page_setup.orientation = 'landscape'; g.page_setup.fitToWidth, g.page_setup.fitToHeight = 1, 0; g.sheet_properties.pageSetUpPr.fitToPage = True
g.freeze_panes = 'A4'
wb._sheets = [wb[x] for x in ['Hướng dẫn', 'Tổng hợp', BH, NX, CC, BX, TC, 'Tồn kho', 'DM Hàng bán', 'DM Khách', 'DM Nhân viên', 'DM Định lượng', 'DM Khác']]
wb.active = 0
wb.save(OUT); print(OUT, OUT.stat().st_size // 1024, 'KB')

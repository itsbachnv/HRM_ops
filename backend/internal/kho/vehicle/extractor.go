package vehicle

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"image/jpeg"
	"strings"

	"github.com/anthropics/anthropic-sdk-go/v2"
	"github.com/anthropics/anthropic-sdk-go/v2/option"
	"github.com/disintegration/imaging"
)

// FieldValue là giá trị bóc tách kèm độ tin cậy 0..1.
type FieldValue struct {
	Value      *string `json:"value"`
	Confidence float64 `json:"confidence"`
}

// TicketExtract là kết quả bóc tách thô.
type TicketExtract struct {
	Fields    map[string]FieldValue `json:"fields"`
	LoCount   *FieldValue           `json:"lo_count,omitempty"` // số lồ nếu phiếu có ghi (không bắt buộc soát)
	LoKg      *FieldValue           `json:"lo_kg,omitempty"`    // số kg trừ (lồ / bì bao) thường viết tay cạnh KL hàng
	Note      string                `json:"note,omitempty"`     // chữ viết tay khác trên phiếu, để người duyệt xem
	PriceUnit string                `json:"price_unit"`
	Model     string                `json:"model"`
	Raw       json.RawMessage       `json:"raw"`
}

// Extractor cho phép thay nhà cung cấp mà không sửa nghiệp vụ.
type Extractor interface {
	Extract(ctx context.Context, img []byte, mime string) (*TicketExtract, error)
	Name() string
}

// NoneExtractor: không bóc tách, để người soát nhập tay.
type NoneExtractor struct{}

func (NoneExtractor) Name() string { return "none" }
func (NoneExtractor) Extract(ctx context.Context, img []byte, mime string) (*TicketExtract, error) {
	return &TicketExtract{Fields: map[string]FieldValue{}, PriceUnit: "TON", Model: "none"}, nil
}

// PrepareImage xoay theo EXIF, thu nhỏ cạnh dài tối đa 1600px, trả JPEG.
func PrepareImage(img []byte) ([]byte, error) {
	src, err := imaging.Decode(bytes.NewReader(img), imaging.AutoOrientation(true))
	if err != nil {
		return nil, fmt.Errorf("không đọc được ảnh (chỉ hỗ trợ JPG/PNG/GIF/WebP): %w", err)
	}
	b := src.Bounds()
	if b.Dx() > 1600 || b.Dy() > 1600 {
		if b.Dx() >= b.Dy() {
			src = imaging.Resize(src, 1600, 0, imaging.Lanczos)
		} else {
			src = imaging.Resize(src, 0, 1600, imaging.Lanczos)
		}
	}
	var out bytes.Buffer
	if err := jpeg.Encode(&out, src, &jpeg.Options{Quality: 85}); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

// ClaudeExtractor dùng Claude (vision) với structured outputs.
type ClaudeExtractor struct {
	client anthropic.Client
	model  string
}

func NewClaudeExtractor(apiKey, model string) *ClaudeExtractor {
	opts := []option.RequestOption{}
	if apiKey != "" {
		opts = append(opts, option.WithAPIKey(apiKey))
	}
	if model == "" {
		model = "claude-opus-5-6"
	}
	return &ClaudeExtractor{client: anthropic.NewClient(opts...), model: model}
}

func (c *ClaudeExtractor) Name() string { return c.model }

const extractPrompt = `Bạn đọc ảnh PHIẾU CÂN HÀNG / PHIẾU XUẤT NHẬP HÀNG của trạm cân tại Việt Nam (chụp bằng điện thoại: ảnh có thể bị XOAY 90° hoặc lộn ngược, nghiêng, mờ, lóa, có chữ viết tay và chữ ký đè lên).
Hãy đọc theo đúng chiều chữ rồi trích các trường sau và trả đúng JSON theo schema:
- ticket_no: số phiếu / mã phiếu cân (vd "Số phiếu: 261222GD113007"), giữ nguyên ký tự.
- weigh_time: ngày giờ cân, định dạng YYYY-MM-DDTHH:MM (giờ Việt Nam). Phiếu thường có 2 dòng "Giờ cân" (lần cân tổng và lần cân bì): lấy thời điểm MUỘN NHẤT. Năm 2 chữ số "26" là 2026; ngày viết dd/mm/yy. Chỉ có ngày thì dùng T00:00.
- vehicle_plate: biển số xe, dạng 51C-123.45 hoặc 51C-1234 (phiếu có thể in liền "99H00627" = 99H-006.27).
- driver_name: tên lái xe.
- customer: dòng "Khách hàng" / "Người mua" / "Nhà cung cấp" (tên như in trên phiếu). KHÔNG lấy tên công ty in ở tiêu đề phiếu (đó là đơn vị cân) trừ khi phiếu không có dòng khách hàng.
- goods_name: tên hàng hóa.
- gross_kg: khối lượng tổng / trọng lượng tổng / cân lần 1, đơn vị kg, chỉ chữ số.
- tare_kg: khối lượng bì / trọng lượng bì / cân lần 2, kg, chỉ chữ số.
- net_kg: khối lượng hàng / trọng lượng hàng / KL tịnh IN SẴN trên phiếu (không lấy số viết tay), kg, chỉ chữ số.
- unit_price: đơn giá, chỉ chữ số (đồng).
- amount: thành tiền, chỉ chữ số (đồng).
- price_unit: "TON" nếu đơn giá tính theo tấn, "KG" nếu theo kg (mặc định "TON").
- lo_count: số lồ / sọt / két / bao bì đựng hàng nếu có ghi (vd "25 lồ"), chỉ chữ số; không có thì null.
- lo_kg: số kg TRỪ thêm (trừ lồ / trừ bì bao / trừ tạp chất), thường VIẾT TAY cạnh khối lượng hàng. Ví dụ in "380 (kg)", viết tay "18" và "362" (380 − 18 = 362) thì lo_kg = 18. Chỉ chữ số; không có thì null.
- handwritten_note: các chữ / số viết tay khác trên phiếu mà không thuộc trường nào ở trên (vd "96-AP"), ghi nguyên văn, cách nhau "; ". Không có thì null.
Quy tắc: KHÔNG đoán. Trường không có trên phiếu hoặc không đọc được thì value = null và confidence = 0.
confidence là mức chắc chắn 0..1 của từng trường (chữ in rõ ≥ 0.9; chữ viết tay hoặc mờ thấp hơn, tối đa 0.8).
Số: phiếu có thể dùng dấu chấm HOẶC dấu phẩy để phân cách hàng nghìn (32.480 kg = 32480; 6,650 (kg) = 6650). Trả số không có dấu phân cách.
Kiểm tra: tổng − bì phải bằng khối lượng hàng; nếu không khớp hãy đọc lại, vẫn không khớp thì giữ số in trên phiếu và hạ confidence.`

func schema() map[string]any {
	fv := map[string]any{
		"type":                 "object",
		"additionalProperties": false,
		"required":             []string{"value", "confidence"},
		"properties": map[string]any{
			"value":      map[string]any{"anyOf": []any{map[string]any{"type": "string"}, map[string]any{"type": "null"}}},
			"confidence": map[string]any{"type": "number"},
		},
	}
	props := map[string]any{"price_unit": map[string]any{"type": "string", "enum": []string{"TON", "KG"}}, "lo_count": fv, "lo_kg": fv, "handwritten_note": fv}
	req := []string{"price_unit", "lo_count", "lo_kg", "handwritten_note"}
	for _, f := range Fields {
		props[f] = fv
		req = append(req, f)
	}
	return map[string]any{"type": "object", "additionalProperties": false, "required": req, "properties": props}
}

func (c *ClaudeExtractor) Extract(ctx context.Context, img []byte, mime string) (*TicketExtract, error) {
	jpg, err := PrepareImage(img)
	if err != nil {
		return nil, err
	}
	params := anthropic.BetaMessageNewParams{
		Model:     anthropic.Model(c.model),
		MaxTokens: 16000,
		Betas:     []anthropic.AnthropicBeta{anthropic.AnthropicBetaServerSideFallback2026_07_01},
		Fallbacks: anthropic.BetaFallbacksParamOfDefault(),
		OutputConfig: anthropic.BetaOutputConfigParam{
			Effort: anthropic.BetaOutputConfigEffortMedium,
			Format: anthropic.BetaJSONOutputFormatParam{Schema: schema()},
		},
		Messages: []anthropic.BetaMessageParam{
			anthropic.NewBetaUserMessage(
				anthropic.NewBetaImageBlock(anthropic.BetaBase64ImageSourceParam{
					Data:      base64.StdEncoding.EncodeToString(jpg),
					MediaType: anthropic.BetaBase64ImageSourceMediaTypeImageJPEG,
				}),
				anthropic.NewBetaTextBlock(extractPrompt),
			),
		},
	}
	msg, err := c.client.Beta.Messages.New(ctx, params)
	if err != nil {
		var apierr *anthropic.Error
		if errors.As(err, &apierr) {
			return nil, fmt.Errorf("Claude API lỗi %d: %s", apierr.StatusCode, apierr.Error())
		}
		return nil, err
	}
	switch msg.StopReason {
	case anthropic.BetaStopReasonRefusal:
		return nil, fmt.Errorf("mô hình từ chối xử lý ảnh này")
	case anthropic.BetaStopReasonSchemaEnforcementFailed:
		return nil, fmt.Errorf("kết quả không đúng schema, sẽ thử lại")
	case anthropic.BetaStopReasonMaxTokens:
		return nil, fmt.Errorf("kết quả bị cắt (max_tokens)")
	}
	var text strings.Builder
	for _, b := range msg.Content {
		if t, ok := b.AsAny().(anthropic.BetaTextBlock); ok {
			text.WriteString(t.Text)
		}
	}
	return ParseExtractJSON([]byte(text.String()), string(msg.Model))
}

// ParseExtractJSON đọc JSON trả về từ mô hình.
func ParseExtractJSON(b []byte, model string) (*TicketExtract, error) {
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(b, &raw); err != nil {
		return nil, fmt.Errorf("JSON bóc tách không hợp lệ: %w", err)
	}
	out := &TicketExtract{Fields: map[string]FieldValue{}, PriceUnit: "TON", Model: model, Raw: b}
	for _, f := range Fields {
		var fv FieldValue
		if v, ok := raw[f]; ok && json.Unmarshal(v, &fv) == nil {
			if fv.Value != nil && strings.TrimSpace(*fv.Value) == "" {
				fv.Value = nil
			}
			if fv.Confidence < 0 {
				fv.Confidence = 0
			}
			if fv.Confidence > 1 {
				fv.Confidence = 1
			}
			if fv.Value == nil {
				fv.Confidence = 0
			}
			out.Fields[f] = fv
		}
	}
	extra := func(k string) *FieldValue {
		var fv FieldValue
		if v, ok := raw[k]; ok && json.Unmarshal(v, &fv) == nil && fv.Value != nil && strings.TrimSpace(*fv.Value) != "" {
			return &fv
		}
		return nil
	}
	out.LoCount, out.LoKg = extra("lo_count"), extra("lo_kg")
	if n := extra("handwritten_note"); n != nil {
		out.Note = strings.TrimSpace(*n.Value)
	}
	if v, ok := raw["price_unit"]; ok {
		var pu string
		if json.Unmarshal(v, &pu) == nil && (pu == "KG" || pu == "TON") {
			out.PriceUnit = pu
		}
	}
	return out, nil
}

// ToTicket chuyển kết quả thô thành phiếu đã chuẩn hóa + độ tin cậy.
func ToTicket(x *TicketExtract) (*Ticket, map[string]float64) {
	t := &Ticket{PriceUnit: x.PriceUnit}
	conf := map[string]float64{}
	for _, f := range Fields {
		fv, ok := x.Fields[f]
		if !ok || fv.Value == nil {
			conf[f] = 0
			continue
		}
		v := strings.TrimSpace(*fv.Value)
		c := fv.Confidence
		switch f {
		case "ticket_no":
			t.TicketNo = &v
		case "driver_name":
			t.DriverName = &v
		case "customer":
			t.Customer = &v
		case "goods_name":
			t.GoodsName = &v
		case "vehicle_plate":
			p := NormalizePlate(v)
			t.VehiclePlate = &p
		case "weigh_time":
			if tm, ok := ParseTimeVN(v); ok {
				t.WeighTime = tm
			} else {
				c = 0
			}
		default:
			n, ok := ParseNumberVN(v)
			if !ok {
				c = 0
				break
			}
			switch f {
			case "gross_kg":
				t.GrossKg = &n
			case "tare_kg":
				t.TareKg = &n
			case "net_kg":
				t.NetKg = &n
			case "unit_price":
				t.UnitPrice = &n
			case "amount":
				t.Amount = &n
			}
		}
		conf[f] = c
	}
	if x.LoCount != nil && x.LoCount.Value != nil {
		if n, ok := ParseNumberVN(*x.LoCount.Value); ok && n >= 0 {
			t.LoCount = &n
			conf["lo_count"] = x.LoCount.Confidence
		}
	}
	// Số kg trừ viết tay: chỉ dùng khi không có số lồ (số lồ × kg/lồ được ưu tiên)
	if x.LoKg != nil && x.LoKg.Value != nil && t.LoCount == nil {
		if n, ok := ParseNumberVN(*x.LoKg.Value); ok && n > 0 {
			t.LoKg = &n
			conf["lo_kg"] = x.LoKg.Confidence
		}
	}
	// Tự bù khối lượng hàng nếu thiếu nhưng có tổng và bì
	if t.NetKg == nil && t.GrossKg != nil && t.TareKg != nil {
		n := *t.GrossKg - *t.TareKg
		t.NetKg = &n
		conf["net_kg"] = 0.7
	}
	return t, conf
}

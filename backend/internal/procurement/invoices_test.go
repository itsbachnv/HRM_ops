package procurement

import (
	"strings"
	"testing"
)

func TestValidateInvoiceItems(t *testing.T) {
	valid := []invoiceLineInput{{PurchaseOrderItemID: 10, Quantity: 1.25, UnitPrice: 123.45}}
	if err := validateInvoiceItems(valid); err != nil {
		t.Fatalf("valid invoice items rejected: %v", err)
	}

	tests := []struct {
		name  string
		items []invoiceLineInput
	}{
		{name: "empty", items: nil},
		{name: "duplicate item", items: []invoiceLineInput{
			{PurchaseOrderItemID: 10, Quantity: 1, UnitPrice: 1},
			{PurchaseOrderItemID: 10, Quantity: 2, UnitPrice: 1},
		}},
		{name: "zero quantity", items: []invoiceLineInput{{PurchaseOrderItemID: 10, Quantity: 0, UnitPrice: 1}}},
		{name: "excess precision", items: []invoiceLineInput{{PurchaseOrderItemID: 10, Quantity: 1.0001, UnitPrice: 1}}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if err := validateInvoiceItems(tt.items); err == nil {
				t.Fatal("expected invalid invoice items to be rejected")
			}
		})
	}
}

func TestInvoiceLineExceptions(t *testing.T) {
	if got := invoiceLineExceptions("Widget", 2, 10, 5, 4, 1, 10); len(got) != 0 {
		t.Fatalf("invoice within received and ordered quantities should match, got %v", got)
	}
	got := invoiceLineExceptions("Widget", 2, 11, 5, 2, 1, 10)
	if len(got) != 2 || !strings.Contains(strings.Join(got, " "), "vượt số lượng đã nhận") ||
		!strings.Contains(strings.Join(got, " "), "đơn giá") {
		t.Fatalf("expected received quantity and price exceptions, got %v", got)
	}
}

func TestInvoiceMatchNoteFitsDatabaseLimit(t *testing.T) {
	note := invoiceMatchNote([]string{strings.Repeat("sai lệch ", 300)})
	if len([]rune(note)) > 2000 {
		t.Fatalf("match note has %d characters; database limit is 2000", len([]rune(note)))
	}
}

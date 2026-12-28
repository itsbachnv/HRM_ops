package procurement

import "testing"

func TestValidateItemsRequiresValidLines(t *testing.T) {
	tests := []struct {
		name  string
		items []itemInput
		ok    bool
	}{
		{name: "valid line", items: []itemInput{{Description: "Paper", Quantity: 2, Unit: "ream", UnitPrice: 10}}, ok: true},
		{name: "valid fractional line", items: []itemInput{{Description: "Oil", Quantity: 1.125, Unit: "liter", UnitPrice: 2.25}}, ok: true},
		{name: "empty request", items: nil},
		{name: "missing description", items: []itemInput{{Quantity: 1, Unit: "box"}}},
		{name: "zero quantity", items: []itemInput{{Description: "Paper", Quantity: 0, Unit: "ream"}}},
		{name: "quantity exceeds database precision", items: []itemInput{{Description: "Oil", Quantity: 1.0001, Unit: "liter"}}},
		{name: "price exceeds database precision", items: []itemInput{{Description: "Paper", Quantity: 1, Unit: "ream", UnitPrice: 1.001}}},
		{name: "negative price", items: []itemInput{{Description: "Paper", Quantity: 1, Unit: "ream", UnitPrice: -1}}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := validateItems(tt.items)
			if (err == nil) != tt.ok {
				t.Fatalf("validateItems() error = %v, want success = %t", err, tt.ok)
			}
		})
	}
}

func TestValidateReceiptItemsRequiresUniquePositiveOrderLines(t *testing.T) {
	tests := []struct {
		name  string
		items []receiptLineInput
		ok    bool
	}{
		{name: "valid partial receipt", items: []receiptLineInput{{PurchaseOrderItemID: 1, Quantity: 0.5}}, ok: true},
		{name: "empty receipt"},
		{name: "invalid item id", items: []receiptLineInput{{PurchaseOrderItemID: 0, Quantity: 1}}},
		{name: "zero quantity", items: []receiptLineInput{{PurchaseOrderItemID: 1, Quantity: 0}}},
		{name: "excess decimal places", items: []receiptLineInput{{PurchaseOrderItemID: 1, Quantity: 0.0001}}},
		{name: "duplicate item", items: []receiptLineInput{{PurchaseOrderItemID: 1, Quantity: 1}, {PurchaseOrderItemID: 1, Quantity: 2}}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := validateReceiptItems(tt.items)
			if (err == nil) != tt.ok {
				t.Fatalf("validateReceiptItems() error = %v, want success = %t", err, tt.ok)
			}
		})
	}
}

func TestValidateOrderItemsRequiresUniqueRequestLinesAndNonnegativePrices(t *testing.T) {
	tests := []struct {
		name  string
		items []orderItemInput
		ok    bool
	}{
		{name: "valid quote", items: []orderItemInput{{RequestItemID: 1, UnitPrice: 15}}, ok: true},
		{name: "valid zero price", items: []orderItemInput{{RequestItemID: 1, UnitPrice: 0}}, ok: true},
		{name: "no lines"},
		{name: "invalid request line", items: []orderItemInput{{RequestItemID: 0, UnitPrice: 15}}},
		{name: "negative quote", items: []orderItemInput{{RequestItemID: 1, UnitPrice: -1}}},
		{name: "excess decimal places", items: []orderItemInput{{RequestItemID: 1, UnitPrice: 1.001}}},
		{name: "duplicate request line", items: []orderItemInput{{RequestItemID: 1, UnitPrice: 10}, {RequestItemID: 1, UnitPrice: 9}}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := validateOrderItems(tt.items)
			if (err == nil) != tt.ok {
				t.Fatalf("validateOrderItems() error = %v, want success = %t", err, tt.ok)
			}
		})
	}
}

func TestValidateApprovedUnitPricePreventsExceedingApprovedEstimate(t *testing.T) {
	for _, tt := range []struct {
		name  string
		quote float64
		ok    bool
	}{
		{name: "below estimate", quote: 9, ok: true},
		{name: "at estimate", quote: 10, ok: true},
		{name: "over estimate", quote: 10.01},
	} {
		t.Run(tt.name, func(t *testing.T) {
			err := validateApprovedUnitPrice(tt.quote, 10)
			if (err == nil) != tt.ok {
				t.Fatalf("validateApprovedUnitPrice() error = %v, want success = %t", err, tt.ok)
			}
		})
	}
}

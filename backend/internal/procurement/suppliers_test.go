package procurement

import "testing"

func TestNormalizeSupplierTrimsFieldsAndAcceptsEmail(t *testing.T) {
	in := supplierInput{Name: "  Acme  ", TaxCode: " 0101 ", Email: " buyer@example.com "}
	if err := normalizeSupplier(&in); err != nil {
		t.Fatal(err)
	}
	if in.Name != "Acme" || in.TaxCode != "0101" || in.Email != "buyer@example.com" {
		t.Fatalf("normalizeSupplier() = %#v", in)
	}
}

func TestNormalizeSupplierRejectsMissingNameAndInvalidEmail(t *testing.T) {
	tests := []struct {
		name  string
		input supplierInput
	}{
		{name: "missing name", input: supplierInput{Email: "buyer@example.com"}},
		{name: "invalid email", input: supplierInput{Name: "Acme", Email: "not-an-email"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if err := normalizeSupplier(&tt.input); err == nil {
				t.Fatal("expected invalid supplier to be rejected")
			}
		})
	}
}

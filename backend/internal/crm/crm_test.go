package crm

import (
	"testing"
	"time"
)

func TestParseDateTimeUsesVietnamTimezone(t *testing.T) {
	got, err := parseDateTime("2026-12-28T09:30")
	if err != nil {
		t.Fatal(err)
	}
	_, offset := got.Zone()
	if offset != 7*60*60 {
		t.Fatalf("expected UTC+7, got %s", got.Format(time.RFC3339))
	}
	if got.UTC().Format(time.RFC3339) != "2026-12-28T02:30:00Z" {
		t.Fatalf("unexpected UTC instant: %s", got.UTC().Format(time.RFC3339))
	}
}

func TestParseDateTimeRejectsInvalidInput(t *testing.T) {
	if _, err := parseDateTime("not-a-date"); err == nil {
		t.Fatal("expected invalid date-time to be rejected")
	}
}

func TestPriorityScoreExplainsUrgencySignalsAndCapsAt100(t *testing.T) {
	now := time.Date(2026, 12, 28, 10, 0, 0, 0, time.FixedZone("UTC+7", 7*60*60))
	score, reasons := priorityScore(80, true, false, "2026-12-28", now)
	if score != 100 {
		t.Fatalf("priorityScore() = %d, want 100", score)
	}
	if len(reasons) != 2 || reasons[0] != "Có follow-up quá hạn" || reasons[1] != "Ngày chốt trong 14 ngày" {
		t.Fatalf("priority reasons = %#v", reasons)
	}
}

func TestPriorityScoreHighlightsMissingFollowUpAndPastCloseDate(t *testing.T) {
	now := time.Date(2026, 12, 28, 10, 0, 0, 0, time.FixedZone("UTC+7", 7*60*60))
	score, reasons := priorityScore(30, false, false, "2026-12-27", now)
	if score != 55 {
		t.Fatalf("priorityScore() = %d, want 55", score)
	}
	if len(reasons) != 2 || reasons[0] != "Chưa có follow-up tiếp theo" || reasons[1] != "Ngày chốt dự kiến đã qua" {
		t.Fatalf("priority reasons = %#v", reasons)
	}
}

package config

import (
	"bufio"
	"os"
	"strconv"
	"strings"
)

// Admin là tài khoản quản trị mặc định khai báo trong file config (.env).
type Admin struct {
	Username     string // ADMIN_USERNAME
	Password     string // ADMIN_PASSWORD
	MustChangePW bool   // ADMIN_MUST_CHANGE_PW: bắt đổi mật khẩu ở lần đăng nhập đầu
	// Sync (ADMIN_SYNC): mỗi lần khởi động đặt lại mật khẩu, mở khóa và gán vai trò ADMIN
	// cho tài khoản này theo đúng config (dùng cho dev, hoặc khi quên mật khẩu admin).
	Sync bool
}

// RTC: máy chủ hỗ trợ gọi thoại, gọi video (xem README, mục Gọi).
type RTC struct {
	STUN, TURN, TURNSecret string // RTC_STUN, RTC_TURN (cách nhau dấu phẩy), RTC_TURN_SECRET của coturn
	CFKeyID, CFKeySecret   string // CF_TURN_KEY_ID, CF_TURN_KEY_SECRET
}

type Config struct {
	AppPort         string
	DBURL           string
	DBROURL         string
	JWTSecret       string
	FileDir         string
	TZ              string
	Extractor       string
	LLMAPIKey       string
	LLMModel        string
	ExtractWorkers  int
	WMSURL          string
	ZaloAppID       string
	ZaloOASecretKey string
	Admin           Admin
	SeedDemo        bool
	CookieSecure    bool
	DevCORSOrigin   string
	RTC             RTC
}

// LoadDotEnv đọc file .env (nếu có) vào biến môi trường, không ghi đè biến đã có.
func LoadDotEnv(path string) {
	f, err := os.Open(path)
	if err != nil {
		return
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		k, v, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		k = strings.TrimSpace(k)
		v = strings.TrimSpace(v)
		if i := strings.Index(v, " #"); i >= 0 {
			v = strings.TrimSpace(v[:i])
		}
		v = strings.Trim(v, `"'`)
		if _, exists := os.LookupEnv(k); !exists {
			os.Setenv(k, v)
		}
	}
}

func get(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}

func Load() Config {
	LoadDotEnv(".env")
	LoadDotEnv("../.env")
	w, _ := strconv.Atoi(get("EXTRACT_WORKERS", "2"))
	if w <= 0 {
		w = 2
	}
	// auto: có khóa API thì bật AI, không có thì tắt
	ext, key := get("EXTRACTOR", "llm"), get("LLM_API_KEY", "")
	if ext == "auto" {
		if ext = "none"; key != "" {
			ext = "llm"
		}
	}
	return Config{
		AppPort:         get("APP_PORT", "5100"),
		DBURL:           get("DB_URL", "postgres://hrm:hrm@localhost:5300/hrm?sslmode=disable"),
		DBROURL:         get("DB_RO_URL", "postgres://hrm_ro:hrm_ro@localhost:5300/hrm?sslmode=disable"),
		JWTSecret:       get("JWT_SECRET", "change-me"),
		FileDir:         get("FILE_DIR", "./data/files"),
		TZ:              get("TZ", "Asia/Ho_Chi_Minh"),
		Extractor:       ext,
		LLMAPIKey:       key,
		LLMModel:        get("LLM_MODEL", "claude-opus-5-6"),
		ExtractWorkers:  w,
		WMSURL:          get("WMS_URL", ""),
		ZaloAppID:       get("ZALO_APP_ID", ""),
		ZaloOASecretKey: get("ZALO_OA_SECRET_KEY", ""),
		Admin: Admin{
			Username:     get("ADMIN_USERNAME", "admin"),
			Password:     get("ADMIN_PASSWORD", "admin123"),
			MustChangePW: get("ADMIN_MUST_CHANGE_PW", "true") == "true",
			Sync:         get("ADMIN_SYNC", "false") == "true",
		},
		SeedDemo:      get("SEED_DEMO", "false") == "true",
		CookieSecure:  get("COOKIE_SECURE", "false") == "true",
		DevCORSOrigin: get("DEV_CORS_ORIGIN", ""),
		RTC: RTC{STUN: get("RTC_STUN", "stun:stun.cloudflare.com:3478"), TURN: get("RTC_TURN", ""), TURNSecret: get("RTC_TURN_SECRET", ""),
			CFKeyID: get("CF_TURN_KEY_ID", ""), CFKeySecret: get("CF_TURN_KEY_SECRET", "")},
	}
}

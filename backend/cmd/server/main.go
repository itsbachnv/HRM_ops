package main

import (
	"context"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"

	"hrm-ops/internal/auth"
	"hrm-ops/internal/chat"
	"hrm-ops/internal/config"
	"hrm-ops/internal/crm"
	"hrm-ops/internal/files"
	"hrm-ops/internal/hrm/attendance"
	"hrm-ops/internal/hrm/payroll"
	"hrm-ops/internal/hrm/people"
	"hrm-ops/internal/hrm/schedule"
	"hrm-ops/internal/hrm/seasonal"
	"hrm-ops/internal/hrm/task"
	"hrm-ops/internal/kho/loading"
	"hrm-ops/internal/kho/sales"
	"hrm-ops/internal/kho/vehicle"
	"hrm-ops/internal/kho/wms"
	"hrm-ops/internal/meta"
	"hrm-ops/internal/module"
	"hrm-ops/internal/platform"
	"hrm-ops/internal/procurement"
	"hrm-ops/internal/push"
	"hrm-ops/internal/rtc"
	"hrm-ops/internal/suggest"
	"hrm-ops/internal/system"
	"hrm-ops/migrations"
	"hrm-ops/web"
)

func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo})))
	cfg := config.Load()
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	db, err := platform.NewPool(ctx, cfg.DBURL)
	if err != nil {
		slog.Error("db", "err", err)
		os.Exit(1)
	}
	defer db.Close()

	// Migration chạy tự động khi khởi động
	goose.SetBaseFS(migrations.FS)
	if err := goose.SetDialect("postgres"); err != nil {
		slog.Error("goose", "err", err)
		os.Exit(1)
	}
	sqlDB := stdlib.OpenDBFromPool(db)
	if len(os.Args) > 1 && os.Args[1] == "migrate" {
		cmd := "up"
		if len(os.Args) > 2 {
			cmd = os.Args[2]
		}
		if err := goose.RunContext(ctx, cmd, sqlDB, "."); err != nil {
			slog.Error("migrate", "err", err)
			os.Exit(1)
		}
		if cmd == "up" {
			if err := auth.Bootstrap(ctx, db, cfg.Admin); err != nil {
				slog.Error("bootstrap", "err", err)
				os.Exit(1)
			}
		}
		return
	}
	if err := goose.UpContext(ctx, sqlDB, "."); err != nil {
		slog.Error("migrate", "err", err)
		os.Exit(1)
	}
	if err := auth.Bootstrap(ctx, db, cfg.Admin); err != nil {
		slog.Error("bootstrap", "err", err)
		os.Exit(1)
	}

	ro, err := platform.NewPool(ctx, cfg.DBROURL)
	if err != nil {
		slog.Error("db ro", "err", err)
		os.Exit(1)
	}
	defer ro.Close()

	system.RegisterHooks()
	engine := meta.NewEngine(db, ro)
	authSvc := &auth.Service{DB: db, Secret: []byte(cfg.JWTSecret), CookieSecure: cfg.CookieSecure}
	fileSvc := &files.Service{DB: db, Dir: cfg.FileDir}
	if err := fileSvc.CheckDir(); err != nil {
		slog.Error("Không ghi được vào thư mục lưu ảnh, tệp: mọi lần gửi ảnh sẽ lỗi", "dir", cfg.FileDir, "err", err)
	}
	var ext vehicle.Extractor = vehicle.NoneExtractor{}
	if cfg.Extractor == "llm" {
		ext = vehicle.NewClaudeExtractor(cfg.LLMAPIKey, cfg.LLMModel)
	}
	vehSvc := &vehicle.Service{
		DB: db, Files: fileSvc, Extractor: ext, Workers: cfg.ExtractWorkers,
		ZaloAppID: cfg.ZaloAppID, ZaloOASecretKey: cfg.ZaloOASecretKey,
	}
	vehSvc.Start(ctx)
	slog.Info("extractor", "name", ext.Name())

	// Phân hệ bật / tắt được ở màn 1008. Lõi (auth, meta, files, system, suggest) luôn chạy.
	sched := &schedule.Service{DB: db}
	att := &attendance.Service{DB: db}
	pushSvc := push.New(db)
	pushSvc.Start(ctx)
	calls := &rtc.Service{STUN: rtc.List(cfg.RTC.STUN), TURN: rtc.List(cfg.RTC.TURN), Secret: cfg.RTC.TURNSecret, KeyID: cfg.RTC.CFKeyID, KeySecret: cfg.RTC.CFKeySecret}
	if !calls.HasRelay() {
		slog.Warn("Gọi thoại, gọi video: chưa có máy chủ TURN, hai máy ở hai mạng khác nhau (nhất là 4G) có thể không nối được")
	}
	chatSvc := &chat.Service{RTC: calls, DB: db, Hub: chat.NewHub(), Verify: authSvc.Verify, Stop: ctx.Done(), Push: pushSvc, ToTickets: vehSvc.FromChat, FileDir: cfg.FileDir, Cards: map[string]module.CardFinder{}}
	chatSvc.Start(ctx)
	mods := []module.Module{
		chatSvc.Module(),
		// Khối HRM
		att.Module(),
		(&seasonal.Service{DB: db, Editable: att.Editable}).Module(),
		(&people.Service{DB: db}).Module(),
		sched.Module(), sched.ShiftModule(),
		(&task.Service{DB: db}).Module(),
		(&payroll.Service{DB: db, PieceWork: loading.PayrollSource{}}).Module(),
		// Khối Kho
		(&loading.Service{DB: db}).Module(),
		vehSvc.Module(),
		(&sales.Service{DB: db}).Module(),
		(&wms.Service{DB: db, WMSURL: cfg.WMSURL}).Module(),
		// Khối CRM / ERP
		(&crm.Service{DB: db}).Module(),
		(&procurement.Service{DB: db}).Module(),
	}

	for _, m := range mods {
		for kind, find := range m.Cards {
			chatSvc.Cards[kind] = find
		}
	}

	r := chi.NewRouter()
	r.Use(middleware.RequestID, middleware.RealIP, middleware.Recoverer, middleware.Compress(5))
	r.Use(func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
			w.Header().Set("X-Content-Type-Options", "nosniff")
			w.Header().Set("Referrer-Policy", "same-origin")
			if cfg.DevCORSOrigin != "" {
				w.Header().Set("Access-Control-Allow-Origin", cfg.DevCORSOrigin)
				w.Header().Set("Access-Control-Allow-Credentials", "true")
				w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
				w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
				if req.Method == http.MethodOptions {
					w.WriteHeader(204)
					return
				}
			}
			next.ServeHTTP(w, req)
		})
	})
	r.Get("/healthz", func(w http.ResponseWriter, _ *http.Request) { w.Write([]byte("ok")) })
	// Ngoài nhóm /api: kết nối giữ lâu, không chịu giới hạn 120 giây
	r.Get("/api/chat/ws", chatSvc.WS)
	r.Route("/api", func(api chi.Router) {
		api.Use(middleware.Timeout(120 * time.Second))
		api.Get("/zalo/webhook", vehSvc.ZaloWebhook)
		api.Post("/zalo/webhook", vehSvc.ZaloWebhook)
		authSvc.Routes(api)
		api.Group(func(pr chi.Router) {
			pr.Use(authSvc.Middleware)
			authSvc.ProtectedRoutes(pr)
			engine.Routes(pr)
			fileSvc.Routes(pr)
			pushSvc.Routes(pr)
			replay := chi.NewRouter()
			module.Mount(replay, mods)
			(&system.Service{DB: db, Modules: mods, Replay: replay}).Routes(pr)
			module.Mount(pr, mods)
			(&suggest.Service{DB: db, Meta: engine}).Routes(pr)
		})
		api.NotFound(func(w http.ResponseWriter, req *http.Request) {
			platform.Fail(w, req, platform.NotFound("API không tồn tại"))
		})
	})
	r.Handle("/*", spaHandler(web.FS()))

	srv := &http.Server{Addr: ":" + cfg.AppPort, Handler: r, ReadHeaderTimeout: 10 * time.Second}
	go func() {
		slog.Info("HRM-Ops chạy", "port", cfg.AppPort)
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			slog.Error("http", "err", err)
			os.Exit(1)
		}
	}()
	<-ctx.Done()
	shut, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = srv.Shutdown(shut)
}

// spaHandler phục vụ file tĩnh, đường dẫn không có file thì trả index.html (React Router).
func spaHandler(fsys fs.FS) http.Handler {
	fileServer := http.FileServer(http.FS(fsys))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := strings.TrimPrefix(r.URL.Path, "/")
		if p == "" {
			p = "index.html"
		}
		if _, err := fs.Stat(fsys, p); err != nil {
			// File build cũ không còn: trả 404 thật. Trả index.html thì trình duyệt nhận HTML thay cho JS → trắng trang.
			if strings.HasPrefix(p, "assets/") {
				w.Header().Set("Cache-Control", "no-store")
				http.NotFound(w, r)
				return
			}
			r.URL.Path = "/"
			p = "index.html"
		}
		if p == "index.html" || p == "sw.js" || p == "push-sw.js" || strings.HasSuffix(p, ".webmanifest") {
			w.Header().Set("Cache-Control", "no-cache")
		} else if strings.HasPrefix(p, "assets/") {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		}
		fileServer.ServeHTTP(w, r)
	})
}

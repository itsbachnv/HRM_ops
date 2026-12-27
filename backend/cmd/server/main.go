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

	"hrm-ops/internal/attendance"
	"hrm-ops/internal/auth"
	"hrm-ops/internal/config"
	"hrm-ops/internal/files"
	"hrm-ops/internal/hr"
	"hrm-ops/internal/loading"
	"hrm-ops/internal/meta"
	"hrm-ops/internal/payroll"
	"hrm-ops/internal/platform"
	"hrm-ops/internal/schedule"
	"hrm-ops/internal/suggest"
	"hrm-ops/internal/system"
	"hrm-ops/internal/task"
	"hrm-ops/internal/vehicle"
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

	hr.Register()
	engine := meta.NewEngine(db, ro)
	authSvc := &auth.Service{DB: db, Secret: []byte(cfg.JWTSecret), CookieSecure: cfg.CookieSecure}
	fileSvc := &files.Service{DB: db, Dir: cfg.FileDir}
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
			(&system.Service{DB: db, WMSURL: cfg.WMSURL}).Routes(pr)
			(&schedule.Service{DB: db}).Routes(pr)
			(&task.Service{DB: db}).Routes(pr)
			(&attendance.Service{DB: db}).Routes(pr)
			(&loading.Service{DB: db}).Routes(pr)
			vehSvc.Routes(pr)
			(&payroll.Service{DB: db}).Routes(pr)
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
			r.URL.Path = "/"
			p = "index.html"
		}
		if p == "index.html" || p == "sw.js" || strings.HasSuffix(p, ".webmanifest") {
			w.Header().Set("Cache-Control", "no-cache")
		} else if strings.HasPrefix(p, "assets/") {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		}
		fileServer.ServeHTTP(w, r)
	})
}

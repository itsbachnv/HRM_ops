# ---- build frontend ----
FROM node:20-alpine AS fe
WORKDIR /fe
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# ---- build backend (nhúng frontend + migration) ----
FROM golang:1.26-alpine AS be
WORKDIR /be
COPY backend/go.mod backend/go.sum ./
RUN go mod download
COPY backend/ ./
RUN rm -rf web/dist && mkdir -p web/dist
COPY --from=fe /fe/dist/ web/dist/
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /hrm-ops ./cmd/server && mkdir /files

# ---- runtime: distroless, user không phải root ----
FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=be /hrm-ops /hrm-ops
COPY --from=be /usr/local/go/lib/time/zoneinfo.zip /zoneinfo.zip
ENV ZONEINFO=/zoneinfo.zip
# Ổ lưu ảnh, tệp: Docker lấy quyền của thư mục này cho volume còn trống; thiếu thì volume thuộc root và app không ghi được
COPY --from=be --chown=65532:65532 /files /data/files
USER nonroot:nonroot
EXPOSE 5100
ENTRYPOINT ["/hrm-ops"]

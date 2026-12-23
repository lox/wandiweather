# syntax=docker/dockerfile:1
FROM golang:1.25.5-bookworm AS builder

WORKDIR /src

COPY go.mod go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download

COPY cmd ./cmd
COPY internal ./internal
# Retain dependencies and compiled packages when source changes invalidate this layer.
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 go build -trimpath -o /wandiweather ./cmd/wandiweather

FROM debian:bookworm-slim

RUN apt-get update && \
    apt-get install -y --no-install-recommends ca-certificates tzdata && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=builder /wandiweather .

# Remove once the WH41 has been checked against a reliable sensor.
ENV DISABLE_CURRENT_AIR_QUALITY=1

EXPOSE 8080

CMD ["./wandiweather", "--db", "/data/wandiweather.db", "--port", "8080"]

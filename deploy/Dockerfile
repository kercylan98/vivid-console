# Multi-stage build for real Vivid cluster node + WebSocket Admin Gateway
FROM golang:alpine AS builder
WORKDIR /src
ENV GOTOOLCHAIN=auto

RUN apk add --no-cache git ca-certificates

COPY go.mod go.sum* ./
COPY gateway ./gateway
COPY deploy/cmd ./deploy/cmd
COPY deploy/workload ./deploy/workload

RUN go mod tidy && \
    CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/vivid-node ./deploy/cmd/vivid-node

FROM alpine:3.21
RUN apk add --no-cache ca-certificates tzdata && mkdir -p /data
COPY --from=builder /out/vivid-node /usr/local/bin/vivid-node
EXPOSE 9100 9443
ENTRYPOINT ["/usr/local/bin/vivid-node"]

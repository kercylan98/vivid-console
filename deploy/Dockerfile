# Multi-stage build for real Vivid cluster node + WebSocket Admin Gateway
FROM golang:alpine AS builder
WORKDIR /src
ENV GOTOOLCHAIN=auto

RUN apk add --no-cache git ca-certificates

COPY gateway ./gateway
COPY deploy/cmd ./cmd

RUN go mod init vivid-demo-node && \
    go get github.com/kercylan98/vivid@dev github.com/gorilla/websocket@v1.5.3 && \
    go mod tidy && \
    CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/vivid-node ./cmd/vivid-node

FROM alpine:3.21
RUN apk add --no-cache ca-certificates tzdata && mkdir -p /data
COPY --from=builder /out/vivid-node /usr/local/bin/vivid-node
EXPOSE 9100 9443
ENTRYPOINT ["/usr/local/bin/vivid-node"]

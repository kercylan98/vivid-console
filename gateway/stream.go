package gateway

import (
	"net/http"
	"time"

	"github.com/gorilla/websocket"
)

// NewWebSocketHandler returns a production-ready http.HandlerFunc implementing
// Vivid Admin Gateway Protocol v1 WS /api/v1/stream with connection limits,
// frame size caps, and automatic 25s ping keepalives.
func NewWebSocketHandler(observer *ObserverActor, guard *WSConnectionGuard) http.HandlerFunc {
	upgrader := websocket.Upgrader{
		CheckOrigin: func(*http.Request) bool { return true },
	}
	return func(w http.ResponseWriter, r *http.Request) {
		ip := ClientIP(r)
		if guard != nil && !guard.Acquire(ip) {
			w.Header().Set("Retry-After", "5")
			http.Error(w, `{"error":"too many concurrent stream connections"}`, http.StatusTooManyRequests)
			return
		}
		if guard != nil {
			defer guard.Release(ip)
		}

		conn, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer conn.Close()
		conn.SetReadLimit(1024)

		ch := observer.Subscribe()
		defer observer.Unsubscribe(ch)

		// Drain incoming client pongs so close detection is immediate.
		done := make(chan struct{})
		go func() {
			defer close(done)
			for {
				if _, _, err := conn.ReadMessage(); err != nil {
					return
				}
			}
		}()

		pingTicker := time.NewTicker(25 * time.Second)
		defer pingTicker.Stop()

		for {
			select {
			case <-done:
				return
			case frame, ok := <-ch:
				if !ok {
					return
				}
				_ = conn.SetWriteDeadline(time.Now().Add(5 * time.Second))
				if err := conn.WriteJSON(frame); err != nil {
					return
				}
			case <-pingTicker.C:
				_ = conn.SetWriteDeadline(time.Now().Add(5 * time.Second))
				if err := conn.WriteJSON(StreamFrame{Type: "ping", Timestamp: time.Now().UnixMilli()}); err != nil {
					return
				}
			}
		}
	}
}

package gateway

import (
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
)

// ClientIP extracts the real client IP behind Cloudflare / Caddy reverse proxies.
func ClientIP(r *http.Request) string {
	if cf := strings.TrimSpace(r.Header.Get("CF-Connecting-IP")); cf != "" {
		return cf
	}
	if xff := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); xff != "" {
		if first, _, ok := strings.Cut(xff, ","); ok {
			return strings.TrimSpace(first)
		}
		return xff
	}
	host, _, err := net.SplitHostPort(strings.TrimSpace(r.RemoteAddr))
	if err == nil && host != "" {
		return host
	}
	return strings.TrimSpace(r.RemoteAddr)
}

type ipBucket struct {
	tokens   float64
	lastSeen time.Time
}

// IPRateLimiter provides a memory-bounded per-IP token bucket with zero external deps.
type IPRateLimiter struct {
	mu         sync.Mutex
	ratePerSec float64
	burst      float64
	maxEntries int
	buckets    map[string]*ipBucket
	lastSweep  time.Time
}

func NewIPRateLimiter(ratePerSec, burst float64, maxEntries int) *IPRateLimiter {
	if ratePerSec <= 0 {
		ratePerSec = 12
	}
	if burst < 1 {
		burst = 24
	}
	if maxEntries < 64 {
		maxEntries = 2048
	}
	return &IPRateLimiter{
		ratePerSec: ratePerSec,
		burst:      burst,
		maxEntries: maxEntries,
		buckets:    make(map[string]*ipBucket, 128),
		lastSweep:  time.Now(),
	}
}

func (l *IPRateLimiter) Allow(ip string) bool {
	if l == nil {
		return true
	}
	now := time.Now()
	l.mu.Lock()
	defer l.mu.Unlock()

	if now.Sub(l.lastSweep) > 60*time.Second || len(l.buckets) >= l.maxEntries {
		for k, b := range l.buckets {
			if now.Sub(b.lastSeen) > 2*time.Minute {
				delete(l.buckets, k)
			}
		}
		l.lastSweep = now
	}

	b, ok := l.buckets[ip]
	if !ok {
		if len(l.buckets) >= l.maxEntries {
			// Under extreme IP-spoofing flood, shed unknown new IPs safely instead of growing RAM.
			return false
		}
		l.buckets[ip] = &ipBucket{
			tokens:   l.burst - 1,
			lastSeen: now,
		}
		return true
	}

	elapsed := now.Sub(b.lastSeen).Seconds()
	b.lastSeen = now
	b.tokens = min(l.burst, b.tokens+elapsed*l.ratePerSec)
	if b.tokens < 1 {
		return false
	}
	b.tokens -= 1
	return true
}

// WSConnectionGuard bounds global and per-IP concurrent WebSocket stream clients.
type WSConnectionGuard struct {
	mu       sync.Mutex
	maxTotal int
	maxPerIP int
	total    int
	perIP    map[string]int
}

func NewWSConnectionGuard(maxTotal, maxPerIP int) *WSConnectionGuard {
	if maxTotal <= 0 {
		maxTotal = 64
	}
	if maxPerIP <= 0 {
		maxPerIP = 4
	}
	return &WSConnectionGuard{
		maxTotal: maxTotal,
		maxPerIP: maxPerIP,
		perIP:    make(map[string]int, 32),
	}
}

func (g *WSConnectionGuard) Acquire(ip string) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.total >= g.maxTotal || g.perIP[ip] >= g.maxPerIP {
		return false
	}
	g.total++
	g.perIP[ip]++
	return true
}

func (g *WSConnectionGuard) Release(ip string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.total > 0 {
		g.total--
	}
	if n := g.perIP[ip]; n <= 1 {
		delete(g.perIP, ip)
	} else {
		g.perIP[ip] = n - 1
	}
}

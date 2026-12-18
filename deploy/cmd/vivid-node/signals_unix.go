//go:build unix

package main

import (
	"os"
	"syscall"
)

func nodeSignals() []os.Signal {
	return []os.Signal{syscall.SIGINT, syscall.SIGTERM, syscall.SIGUSR1}
}

func isDrainSignal(sig os.Signal) bool { return sig == syscall.SIGUSR1 }

package main

import "os"

func nodeSignals() []os.Signal { return []os.Signal{os.Interrupt} }

func isDrainSignal(os.Signal) bool { return false }

#!/usr/bin/env python3
"""Opt-in host-side deployment rehearsal. All changes are real Docker operations.

Runs outside Console/Gateway; the public API cannot start an exercise. Independent
random schedules may overlap, but each Raft group keeps at least two of three
voters. A durable recovery journal covers interrupted pauses/stops/crashes.
"""
import argparse
import concurrent.futures
import fcntl
import json
import logging
import os
from pathlib import Path
import random
import signal
import subprocess
import threading
import time
import urllib.request

LOG = logging.getLogger("vivid-rehearsal")
BASE = {
    "primary": {"url": "http://127.0.0.1:19443/api/v1/snapshot", "services": [
        "coord-east-01", "coord-west-02", "coord-south-03", "worker-east-01", "worker-west-01"],
        "voters": ["coord-east-01", "coord-west-02", "coord-south-03"]},
    "edge": {"url": "http://127.0.0.1:19444/api/v1/snapshot", "services": [
        "edge-ap-01", "edge-ap-02", "edge-eu-03"],
        "voters": ["edge-ap-01", "edge-ap-02", "edge-eu-03"]},
}
# Never target gateway/bootstrap nodes, unrelated services, networks or volumes.
TARGETS = {
    "worker-east-01": ("primary", "vivid-c1-worker-east-01", False),
    "worker-west-01": ("primary", "vivid-c1-worker-west-01", False),
    "elastic-primary": ("primary", "vivid-c1-elastic-primary", False),
    "elastic-edge": ("edge", "vivid-c2-elastic-edge", False),
    "coord-west-02": ("primary", "vivid-c1-coord-west-02", True),
    "coord-south-03": ("primary", "vivid-c1-coord-south-03", True),
    "edge-ap-02": ("edge", "vivid-c2-edge-ap-02", True),
    "edge-eu-03": ("edge", "vivid-c2-edge-eu-03", True),
}


class Rehearsal:
    def __init__(self, compose, state_dir, interval=8, fault_min=9, fault_max=18):
        self.compose = str(Path(compose).resolve(strict=True))
        self.state_dir = Path(state_dir)
        self.state_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.journal = self.state_dir / "recovery.json"
        self.pending = json.loads(self.journal.read_text()) if self.journal.exists() else {}
        if not isinstance(self.pending, dict) or any(key not in TARGETS for key in self.pending):
            raise ValueError("invalid recovery journal; refuse unlisted targets")
        self.interval, self.fault_min, self.fault_max = interval, fault_min, fault_max
        self.stop = threading.Event()
        self.lock = threading.Lock()
        self.cluster_locks = {key: threading.Lock() for key in BASE}
        self.random = random.SystemRandom()

    def command(self, *args):
        # No shell, no dynamically constructed filesystem commands.
        LOG.info("docker %s", " ".join(args))
        return subprocess.run(["docker", *args], check=True, capture_output=True, text=True, timeout=55).stdout

    def compose_command(self, *args):
        return self.command("compose", "--project-name", "vivid-live-clusters", "-f", self.compose,
                            "--profile", "rehearsal", *args)

    def remember(self, service, active):
        if service not in TARGETS:
            raise ValueError("target not allowed")
        with self.lock:
            if active:
                self.pending[service] = {"recordedAt": time.time()}
            else:
                self.pending.pop(service, None)
            temp = self.journal.with_suffix(".tmp")
            with temp.open("w") as file:
                json.dump(self.pending, file)
                file.flush()
                os.fsync(file.fileno())
            os.replace(temp, self.journal)
            directory = os.open(self.state_dir, os.O_DIRECTORY)
            try:
                os.fsync(directory)
            finally:
                os.close(directory)

    def snapshot(self, cluster):
        with urllib.request.urlopen(BASE[cluster]["url"], timeout=5) as response:
            return json.load(response)

    def healthy(self, cluster, voters_only=False, since=0):
        try:
            data = self.snapshot(cluster)
            coord = data["coordination"]
            proof = coord["quorumCheck"]
            age = time.time() * 1000 - proof["checkedAt"]
            if not (proof["state"] == "available" and proof["term"] == coord["term"]
                    and 0 <= age < min(proof["validForMs"], 15000)):
                return False
            if voters_only:
                for name in BASE[cluster]["voters"]:
                    # All three must currently answer telemetry before taking one out.
                    nodes = [n for n in data["nodes"] if n.get("name") == name and n.get("status") == "UP"]
                    if not any((n.get("reachability") == "REACHABLE" or name == BASE[cluster]["voters"][0]) and
                               n.get("runtime", {}).get("sampledAt", 0) >= since and
                               0 <= time.time() * 1000 - n.get("runtime", {}).get("sampledAt", 0) < 7000
                               for n in nodes):
                        return False
            return True
        except (OSError, ValueError, KeyError, TypeError):
            LOG.warning("health precondition unavailable for %s", cluster)
            return False

    def recover(self, service):
        _, container, _ = TARGETS[service]
        # Inspect just the allowlisted container. An absent elastic node is recreated.
        try:
            state = json.loads(self.command("inspect", "--format", "{{json .State}}", container))
        except subprocess.CalledProcessError:
            self.compose_command("up", "-d", "--no-deps", "--no-build", service)
        else:
            if state.get("Paused"):
                self.command("unpause", container)
            if not state.get("Running"):
                self.command("start", container)
        self.remember(service, False)
        LOG.info("recovered service=%s", service)

    def recover_pending(self):
        failed = []
        for service in list(self.pending):
            try:
                self.recover(service)
            except Exception:
                failed.append(service)
                LOG.exception("recovery pending service=%s", service)
        return not failed

    def action(self, service, kind):
        if service not in TARGETS or kind not in {"join", "leave", "restart", "pause", "crash"}:
            raise ValueError("action or target not allowed")
        cluster, container, voter = TARGETS[service]
        if kind in {"join", "leave"} and not service.startswith("elastic-"):
            raise ValueError("membership churn only applies to disposable workers")
        gate = self.cluster_locks[cluster] if voter else threading.Lock()
        with gate:
            # Membership joins are recovery actions and remain allowed while degraded.
            if self.stop.is_set() or (kind != "join" and not self.healthy(cluster, voters_only=voter)):
                LOG.warning("skipped service=%s action=%s reason=health-or-stop", service, kind)
                return False
            if voter:
                with self.lock:
                    if any(TARGETS[s][0] == cluster and TARGETS[s][2] for s in self.pending):
                        return False
            LOG.info("begin cluster=%s service=%s action=%s", cluster, service, kind)
            self.remember(service, True)
            success = False
            try:
                if kind == "join":
                    self.compose_command("up", "-d", "--no-deps", "--no-build", service)
                elif kind == "leave":
                    self.command("stop", "--time", "12", container)
                    self.compose_command("rm", "-f", service)
                elif kind == "restart":
                    self.command("restart", "--time", "12", container)
                else:
                    self.command("pause" if kind == "pause" else "kill", container)
                    self.stop.wait(self.random.uniform(self.fault_min, self.fault_max))
                    self.recover(service)
                success = True
            finally:
                if success:
                    self.remember(service, False)
                else:
                    self.recover(service)
            # Serialize voter disruptions through verified telemetry recovery, but
            # worker timelines and the other cluster continue independently.
            if voter:
                recovered_at = time.time() * 1000
                deadline = time.monotonic() + 120
                while not self.stop.is_set() and time.monotonic() < deadline:
                    if self.healthy(cluster, voters_only=True, since=recovered_at):
                        break
                    self.stop.wait(2)
            LOG.info("completed cluster=%s service=%s action=%s", cluster, service, kind)
            return True

    def run(self):
        if not self.recover_pending():
            raise RuntimeError("unresolved recovery; new disruptions disabled")
        schedule = {
            "elastic-primary": {"due": time.monotonic() + 2, "present": False},
            "elastic-edge": {"due": time.monotonic() + 5, "present": False},
            "worker-east-01": {"due": time.monotonic() + 30},
            "worker-west-01": {"due": time.monotonic() + 45},
            "primary-voter": {"due": time.monotonic() + 65},
            "edge-voter": {"due": time.monotonic() + 80},
        }
        with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
            try:
                while not self.stop.wait(1):
                    for key, item in schedule.items():
                        future = item.get("future")
                        if future is not None:
                            if not future.done():
                                continue
                            try:
                                completed = future.result()
                                if key.startswith("elastic-") and completed:
                                    item["present"] = not item["present"]
                            except Exception:
                                LOG.exception("action failed timeline=%s", key)
                                # Do not silently continue with a failed restoration.
                                if not self.recover_pending():
                                    self.stop.set()
                            item["future"] = None
                            factor = 1 if key.startswith("elastic-") else 4 if key.endswith("voter") else 2
                            item["due"] = time.monotonic() + self.random.uniform(self.interval, self.interval * 3) * factor
                        if item["due"] > time.monotonic():
                            continue
                        if key.endswith("voter"):
                            cluster = key.split("-")[0]
                            service = self.random.choice(BASE[cluster]["voters"][1:])
                            kind = self.random.choice(["restart", "pause", "crash"])
                        elif key.startswith("elastic-"):
                            service, kind = key, "leave" if item["present"] else "join"
                        else:
                            service, kind = key, self.random.choice(["restart", "pause", "crash"])
                        item["future"] = pool.submit(self.action, service, kind)
            finally:
                self.stop.set()
        if not self.recover_pending():
            raise RuntimeError("recovery incomplete; journal retained")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--compose", required=True)
    parser.add_argument("--state-dir", default="/var/lib/vivid-rehearsal")
    parser.add_argument("--interval", type=float, default=float(os.getenv("VIVID_REHEARSAL_INTERVAL", "8")))
    parser.add_argument("--fault-min", type=float, default=9)
    parser.add_argument("--fault-max", type=float, default=18)
    parser.add_argument("--recover-only", action="store_true")
    args = parser.parse_args()
    if args.interval < 3 or not (1 <= args.fault_min <= args.fault_max <= 40):
        parser.error("interval >= 3s; fault durations 1..40s required")
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    controller = Rehearsal(args.compose, args.state_dir, args.interval, args.fault_min, args.fault_max)
    with (controller.state_dir / "controller.lock").open("w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        signal.signal(signal.SIGTERM, lambda *_: controller.stop.set())
        signal.signal(signal.SIGINT, lambda *_: controller.stop.set())
        if args.recover_only:
            if not controller.recover_pending():
                raise SystemExit(1)
        else:
            controller.run()


if __name__ == "__main__":
    main()

"""Exercise rehearsal concurrency and recovery without touching Docker."""
import json
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from controller import Rehearsal


class ControllerTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.compose = Path(self.temp.name) / "compose.yml"
        self.compose.write_text("services: {}")
        self.controller = Rehearsal(self.compose, Path(self.temp.name) / "state", fault_min=.01, fault_max=.01)

    def snapshot(self):
        now = time.time() * 1000
        return {"coordination": {"term": 4, "quorumCheck": {
            "state": "available", "term": 4, "checkedAt": now, "validForMs": 15000}},
            "nodes": [{"name": name, "status": "UP", "reachability": "UNKNOWN" if index == 0 else "REACHABLE",
                       "runtime": {"sampledAt": now}} for index, name in
                      enumerate(["coord-east-01", "coord-west-02", "coord-south-03"])]}

    def test_health_requires_fresh_majority_and_all_voters_before_disruption(self):
        data = self.snapshot()
        with patch.object(self.controller, "snapshot", return_value=data):
            self.assertTrue(self.controller.healthy("primary", True))
            data["nodes"][1]["runtime"]["sampledAt"] -= 10000
            self.assertFalse(self.controller.healthy("primary", True))
            self.assertTrue(self.controller.healthy("primary", False))
            data["coordination"]["quorumCheck"]["term"] = 3
            self.assertFalse(self.controller.healthy("primary"))

    def test_denied_health_never_runs_docker(self):
        with patch.object(self.controller, "healthy", return_value=False), patch.object(self.controller, "command") as command:
            self.assertFalse(self.controller.action("coord-west-02", "crash"))
            command.assert_not_called()
        with self.assertRaises(ValueError):
            self.controller.action("family-drama-pg", "crash")
        with self.assertRaises(ValueError):
            self.controller.action("coord-west-02", "leave")

    def test_failed_pause_has_durable_recovery(self):
        recovered = []
        def command(*args):
            if args[0] == "pause":
                raise RuntimeError("injected connection failure")
            return json.dumps({"Paused": True, "Running": True})
        def recover(service):
            recovered.append(service)
            self.controller.remember(service, False)
        with patch.object(self.controller, "healthy", return_value=True), \
             patch.object(self.controller, "command", side_effect=command), \
             patch.object(self.controller, "recover", side_effect=recover):
            with self.assertRaises(RuntimeError):
                self.controller.action("worker-east-01", "pause")
        self.assertEqual(recovered, ["worker-east-01"])
        self.controller.remember("worker-west-01", True)
        restarted = Rehearsal(self.compose, self.controller.state_dir)
        commands = []
        def recovered_command(*args):
            commands.append(args)
            return '{"Paused":true,"Running":true}'
        with patch.object(restarted, "command", side_effect=recovered_command):
            self.assertTrue(restarted.recover_pending())
        self.assertIn(("unpause", "vivid-c1-worker-west-01"), commands)
        self.assertEqual(json.loads(restarted.journal.read_text()), {})

    def test_worker_actions_overlap_without_global_serialization(self):
        barrier = threading.Barrier(2)
        errors = []
        def command(*args):
            if args[0] == "restart":
                barrier.wait(timeout=3)
            return ""
        def action(service):
            try:
                self.controller.action(service, "restart")
            except Exception as error:
                errors.append(error)
        with patch.object(self.controller, "healthy", return_value=True), patch.object(self.controller, "command", side_effect=command):
            threads = [threading.Thread(target=action, args=(service,)) for service in ["worker-east-01", "worker-west-01"]]
            for thread in threads:
                thread.start()
            for thread in threads:
                thread.join(timeout=5)
            self.assertFalse(any(thread.is_alive() for thread in threads))
            self.assertFalse(errors)

    def test_voters_of_same_cluster_do_not_overlap(self):
        active = 0
        peak = 0
        lock = threading.Lock()
        def command(*args):
            nonlocal active, peak
            if args[0] == "restart":
                with lock:
                    active += 1
                    peak = max(peak, active)
                time.sleep(.04)
                with lock:
                    active -= 1
            return ""
        with patch.object(self.controller, "healthy", return_value=True), patch.object(self.controller, "command", side_effect=command):
            threads = [threading.Thread(target=self.controller.action, args=(service, "restart")) for service in ["coord-west-02", "coord-south-03"]]
            for thread in threads:
                thread.start()
            for thread in threads:
                thread.join(timeout=5)
        self.assertEqual(peak, 1)


if __name__ == "__main__":
    unittest.main()

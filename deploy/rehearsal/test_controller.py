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

    def test_unknown_reachability_only_allowed_for_actual_observer(self):
        data = self.snapshot()
        data["coordination"]["localNodeId"] = 2
        for index, node in enumerate(data["nodes"]):
            node["coordinationNodeId"] = index + 1
            node["reachability"] = "UNKNOWN" if index == 1 else "REACHABLE"
        with patch.object(self.controller, "snapshot", return_value=data):
            self.assertTrue(self.controller.healthy("primary", True))
            data["nodes"][2]["reachability"] = "UNKNOWN"
            self.assertFalse(self.controller.healthy("primary", True))

    def test_snapshot_falls_back_when_primary_gateway_is_unavailable(self):
        from io import BytesIO
        data = self.snapshot()
        calls = []
        def open_url(url, **_):
            calls.append(url)
            if len(calls) == 1: raise OSError("gateway down")
            return BytesIO(json.dumps(data).encode())
        with patch("controller.urllib.request.urlopen", side_effect=open_url):
            self.assertEqual(self.controller.snapshot("primary"), data)
        self.assertIn(":19445/", calls[1])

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


    def test_eviction_is_nonvoter_only_and_recreates_container(self):
        with self.assertRaises(ValueError):
            self.controller.action("coord-west-02", "evict")
        commands = []
        def command(*args):
            commands.append(args)
            if args[0] == "inspect":
                raise __import__("subprocess").CalledProcessError(1, args)
            return ""
        with patch.object(self.controller, "healthy", return_value=True), patch.object(self.controller, "command", side_effect=command):
            self.assertTrue(self.controller.action("worker-east-01", "evict"))
        self.assertIn(("rm", "--force", "vivid-c1-worker-east-01"), commands)
        self.assertTrue(any("up" in c and "worker-east-01" in c for c in commands))
        self.assertEqual(self.controller.pending, {})

    def test_drained_running_host_restarts_after_controller_interruption(self):
        self.controller.remember("worker-east-01", True, restart_required=True)
        restarted = Rehearsal(self.compose, self.controller.state_dir)
        with patch.object(restarted, "command", return_value='{"Paused":false,"Running":true}') as command:
            self.assertTrue(restarted.recover_pending())
            command.assert_any_call("restart", "--time", "12", "vivid-c1-worker-east-01")

    def test_migration_requires_new_active_owner_and_higher_generation(self):
        actors = {"probe/a": ("old", 5)}
        data = {"virtualActors": [{"id":"probe/a", "ownerNodeId":"new", "generation":6, "status":"ACTIVE"}]}
        with patch.object(self.controller, "snapshot", return_value=data), patch.object(self.controller, "command") as command:
            self.assertTrue(self.controller.migrate("primary", "worker-east-01", "vivid-c1-worker-east-01", actors))
            command.assert_called_once_with("kill", "--signal", "USR1", "vivid-c1-worker-east-01")
            data["virtualActors"][0]["generation"] = 5
            with patch.object(self.controller.stop, "wait", side_effect=lambda _: self.controller.stop.set()):
                self.assertFalse(self.controller.migrate("primary", "worker-east-01", "vivid-c1-worker-east-01", actors))

    def test_unobserved_migration_cannot_drain_host(self):
        with patch.object(self.controller, "healthy", return_value=True), patch.object(self.controller, "migration_actors", return_value={}), patch.object(self.controller, "command") as command:
            self.assertFalse(self.controller.action("worker-east-01", "migrate"))
            command.assert_not_called()

    def test_same_worker_actions_are_serialized(self):
        active, peak = 0, 0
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
            threads = [threading.Thread(target=self.controller.action, args=("worker-east-01", "restart")) for _ in range(2)]
            for thread in threads: thread.start()
            for thread in threads: thread.join(timeout=5)
        self.assertEqual(peak, 1)


if __name__ == "__main__":
    unittest.main()

import importlib.util
import tempfile
import unittest
from pathlib import Path

SOURCE = Path(__file__).parent / "src/local_muse_connector/bin/multi_device.py"
spec = importlib.util.spec_from_file_location("muse_multi_device_cache_test", SOURCE)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

class CatalogCacheTests(unittest.TestCase):
    def test_catalog_is_reused_across_calls_and_force_refreshes(self):
        calls = []
        def transport(device, method, route):
            calls.append((device["device_id"], method, route))
            return 200, {"device": {"id": device["device_id"]}, "tools": []}
        module.real_transport = transport
        device = {"device_id": "a" * 32, "host": "pc-a.tailtest.ts.net"}
        with tempfile.TemporaryDirectory() as tmp:
            cache = Path(tmp) / "catalog-cache.json"
            first = module.fetch_catalog(device, transport=transport, cache_path=cache)
            second = module.fetch_catalog(device, transport=transport, cache_path=cache)
            self.assertEqual(first, second)
            self.assertEqual(len(calls), 1)
            module.fetch_catalog(device, transport=transport, force=True, cache_path=cache)
            self.assertEqual(len(calls), 2)

    def test_cache_is_scoped_to_device_and_host(self):
        calls = []
        def transport(device, method, route):
            calls.append(device["device_id"])
            return 200, {"device": {"id": device["device_id"]}, "tools": []}
        module.real_transport = transport
        a = {"device_id": "a" * 32, "host": "pc-a.tailtest.ts.net"}
        b = {"device_id": "b" * 32, "host": "pc-b.tailtest.ts.net"}
        with tempfile.TemporaryDirectory() as tmp:
            cache = Path(tmp) / "catalog-cache.json"
            module.fetch_catalog(a, transport=transport, cache_path=cache)
            module.fetch_catalog(b, transport=transport, cache_path=cache)
            self.assertEqual(calls, ["a" * 32, "b" * 32])

    def test_failed_refresh_does_not_return_stale_cache(self):
        calls = []
        def transport(device, method, route):
            calls.append(route)
            if len(calls) == 1:
                return 200, {"device": {"id": device["device_id"]}, "tools": []}
            return 503, {}
        module.real_transport = transport
        device = {"device_id": "c" * 32, "host": "pc-c.tailtest.ts.net"}
        with tempfile.TemporaryDirectory() as tmp:
            cache = Path(tmp) / "catalog-cache.json"
            module.fetch_catalog(device, transport=transport, cache_path=cache)
            with self.assertRaises(module.MultiDeviceError):
                module.fetch_catalog(device, transport=transport, force=True, cache_path=cache)



class RuntimeRouting(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path=Path(self.tmp.name)/"routes.json"
        self.devices=[dict(device_id=c*32, name=c, host=c+".tailtest.ts.net") for c in "ab"]
        self.threads=["11111111-1111-4111-8111-11111111111"+str(i) for i in range(2)]
        self.calls=[]
        self.state="running"
        self.rev="v1"
        for i,d in enumerate(self.devices):
            module.register_thread(self.threads[i],"conn-test-0001","paaaa__",self.devices,
                device_selector=d["device_id"],path=self.path,transport=self.transport)

    def transport(self,d,method,route,body=None,timeout=30):
        self.calls.append((d["name"],route,body))
        if route.endswith("/revision"):
            return 200,{"revision":self.rev,"id":d["device_id"]}
        if route.endswith("/catalog"):
            return 200,{"revision":self.rev,"device":{"id":d["device_id"],"name":d["name"],"requireTarget":True},
                "protocol":"workspace-v2","projects":[{"name":"Shared","prefix":"paaaa__","logicalKey":"shared",
                "connectorIds":["conn-test-0001"]}],"tools":[{"name":"paaaa__run_terminal"}]}
        if body["name"].endswith("task_status"):
            return 200,{"id":body["arguments"]["id"],"state":self.state}
        return 200,{"id":"test-task-"+d["name"],"state":"running"}

    def submit(self,i,key):
        return module.thread_call(self.threads[i],"run_terminal",{},self.devices,path=self.path,
            transport=self.transport,request_id=key)

    def test_duplicate_and_cross_device(self):
        first=self.submit(0,"request001")
        duplicate=self.submit(0,"request001")
        self.assertTrue(duplicate["body"]["duplicate"])
        self.assertEqual(first["receipt"],duplicate["receipt"])
        with self.assertRaises(module.MultiDeviceError):
            self.submit(1,"request002")
        self.state="completed"
        self.assertEqual(self.submit(1,"request002")["receipt"]["device_name"],"b")
        self.assertEqual(len([c for c in self.calls if c[2] and c[2]["name"].endswith("run_terminal")]),2)

    def test_uncertain_does_not_replay(self):
        first=self.submit(0,"request001")
        self.state="uncertain"
        with self.assertRaises(module.MultiDeviceError):
            self.submit(1,"request002")
        rid=first["receipt"]["receipt_id"]
        with self.assertRaises(module.MultiDeviceError):
            module.reconcile_receipt(self.threads[1],rid,self.path)
        module.reconcile_receipt(self.threads[0],rid,self.path)
        self.assertTrue(self.submit(0,"request001")["body"]["duplicate"])
        self.submit(1,"request002")

    def test_concurrent_writers(self):
        from concurrent.futures import ThreadPoolExecutor
        from threading import Barrier
        barrier = Barrier(2)
        def write(i):
            barrier.wait(timeout=5)
            try:
                self.submit(i, "concurrent" + str(i))
                return "submitted"
            except module.MultiDeviceError as error:
                self.assertIn("project busy", str(error))
                return "blocked"
        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertEqual(sorted(pool.map(write, [0, 1])), ["blocked", "submitted"])
        self.assertEqual(len(module.read_state(self.path)["tasks"]), 1)

    def test_revision(self):
        from unittest.mock import patch
        transport=self.transport
        def get():
            return module.fetch_catalog(self.devices[0],transport=transport,ttl=-1,cache_path=self.path.parent/"cache.json")
        with patch.object(module,"real_transport",transport):
            get()
            self.calls.clear()
            self.assertEqual(get()["revision"],"v1")
            self.assertEqual([c[1] for c in self.calls],["/v1/catalog/revision"])
            self.rev="v2"
            self.assertEqual(get()["revision"],"v2")
            self.assertEqual(self.calls[-1][1],"/v1/catalog")

if __name__ == '__main__': unittest.main()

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

if __name__ == "__main__":
    unittest.main()

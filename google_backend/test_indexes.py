import unittest
from generate_indexes import generate

class IndexesTest(unittest.TestCase):
    def test_index_generation_and_raw_exemption(self):
        config = generate("stage1")
        self.assertTrue(all(i["collectionGroup"].startswith("stage1_") for i in config["indexes"]))
        self.assertEqual(config["fieldOverrides"][0]["fieldPath"], "raw_json")
        self.assertEqual(config["fieldOverrides"][0]["indexes"], [])
        with self.assertRaises(ValueError): generate("../bad")

if __name__ == "__main__": unittest.main()

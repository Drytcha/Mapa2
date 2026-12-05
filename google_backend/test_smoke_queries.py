import os
import unittest
from unittest.mock import patch
from google.cloud import firestore
from test_end_to_end import MemoryFirestore
import smoke_queries

class SmokeQueriesTest(unittest.TestCase):
    def test_full_synthetic_smoke_and_cleanup(self):
        fake = MemoryFirestore()
        with patch.object(firestore, 'Client', return_value=fake), \
             patch.object(firestore, 'transactional', lambda fn: fn), \
             patch.dict(os.environ, {}, clear=False):
            smoke_queries.run('project', 'smoke12345678')
        self.assertEqual(fake.data, {})

    def test_rejects_existing_collection_without_deleting(self):
        fake = MemoryFirestore()
        fake.data[('smoke12345678_control', 'old')] = {'x':1}
        with patch.object(firestore, 'Client', return_value=fake):
            with self.assertRaises(ValueError): smoke_queries.run('project', 'smoke12345678')
        self.assertEqual(len(fake.data), 1)

if __name__ == '__main__': unittest.main()

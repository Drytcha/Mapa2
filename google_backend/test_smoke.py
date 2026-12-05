import unittest
from unittest.mock import patch
import smoke_firestore

class Reference:
    def __init__(self): self.deleted = False
    def get(self):
        class Snap:
            exists = True
            def to_dict(inner): return captured[0]
        return Snap()
    def delete(self): self.deleted = True

captured = []

class SmokeTest(unittest.TestCase):
    def test_only_generated_reference_and_cleanup(self):
        ref = Reference()
        class Collection:
            def document(self, doc_id): return ref
        class Client:
            def collection(self, name):
                self.name = name
                return Collection()
        client = Client()
        def write(c, prefix, mutations):
            self.assertTrue(prefix.startswith("smoke"))
            captured[:] = [mutations[0][2]]
            return 1 if len(calls) == 0 else 0
        calls = []
        def writer(*args):
            result = write(*args)
            calls.append(result)
            return result
        with patch.object(smoke_firestore.firestore, 'Client', return_value=client), \
             patch.object(smoke_firestore, 'write_mutations', side_effect=writer):
            smoke_firestore.smoke('project')
        self.assertTrue(ref.deleted)
        self.assertTrue(client.name.startswith('smoke'))
        self.assertEqual(calls, [1, 0])

if __name__ == '__main__': unittest.main()

import unittest
from configure_test_indexes import commands

class ConfigureTest(unittest.TestCase):
    def test_commands_only_target_isolated_prefix_and_no_deletes(self):
        result = commands('project', 'smoke12345678')
        self.assertEqual(len(result), 7)
        self.assertTrue(all('delete' not in cmd for cmd in result))
        self.assertTrue(all('project' in cmd for cmd in result))
        with self.assertRaises(ValueError): commands('project', 'history')

if __name__ == '__main__': unittest.main()

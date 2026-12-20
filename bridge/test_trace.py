import re
import unittest

from extension.trace import scalar_fields


class TraceFieldsTest(unittest.TestCase):
    def test_snapshot_preserves_amount_and_filters_private_fields(self):
        private_fields = re.compile("private", re.I)
        event = {"total": 1200, "private": "example"}
        before = scalar_fields({"event": event}, private_fields)
        event["total"] -= 150
        after = scalar_fields({"event": event}, private_fields)
        self.assertEqual(before, {"event.total": 1200})
        self.assertEqual(after, {"event.total": 1050})

    def test_circular_dictionary_is_bounded(self):
        event = {}
        event["self"] = event
        fields = scalar_fields({"event": event}, re.compile("private"))
        self.assertEqual(fields, {})

"""LG.com 원문에 남은 겹따옴표는 그릴 때 하나로 (2026-12-24, WT1410NHEG 각주). 크롤 결과는 그대로.
Run: PYTHONPATH=crawler-py python -m unittest discover -s tests -p test_doubled_quotes.py
"""
import unittest

from content_gen.model import _quotes


class T(unittest.TestCase):
    def test_pairs_only(self):
        self.assertEqual(_quotes('ตัวเลือก ""Prepare to Dry""\u2028*ผล'), 'ตัวเลือก "Prepare to Dry"\u2028*ผล')
        self.assertEqual(_quotes('say \\"AI DD\\" now'), 'say "AI DD" now')
        for same in ('55"" TV', '55" and 65"', 'a "" b', '"ok"', '27" ""', ''):
            self.assertEqual(_quotes(same), same)

    def test_nested_and_source_untouched(self):
        s = {"text": '""A""', "disclaimers": ['""B""'], "media": [{"pc_url": 'https://x/""a"".jpg'}]}
        self.assertEqual(_quotes(s), {"text": '"A"', "disclaimers": ['"B"'], "media": [{"pc_url": 'https://x/""a"".jpg'}]})
        self.assertEqual(s["text"], '""A""')


if __name__ == "__main__":
    unittest.main()

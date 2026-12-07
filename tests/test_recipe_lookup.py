import unittest
from unittest.mock import patch

import recipe_lookup as recipes


class AutomaticLookupTests(unittest.TestCase):
    def test_uses_matching_dish_and_skips_unrelated_search_results(self):
        results = [
            {'title': 'Butter Dal & Jeera Rice', 'url': 'https://www.cookwithmanali.com/dal/'},
            {'title': 'Instant Pot Jeera Rice', 'url': 'https://www.cookwithmanali.com/instant-pot-jeera-rice/'},
        ]
        dish = {'steps': 'Cook the rice.', 'ingredients': [{'name': 'rice'}]}
        with patch.object(recipes, 'lookup', return_value=results), patch.object(recipes, 'web_recipe', return_value=dish) as get:
            self.assertEqual(recipes.main({'action':'auto', 'name':'Jeera Rice'}), {'recipe':dish})
            get.assert_called_once_with(results[1]['url'])

    def test_linked_video_takes_precedence(self):
        dish = {'steps':'', 'ingredients':[{'name':'rice'}]}
        with patch.object(recipes, 'youtube_recipe', return_value=dish), patch.object(recipes, 'lookup') as search:
            self.assertEqual(recipes.main({'action':'auto','name':'Rice','video':'abcdefghijk'}), {'recipe':dish})
            search.assert_not_called()

    def test_failed_video_tries_written_recipe_and_never_substitutes_unrelated_dish(self):
        with patch.object(recipes, 'youtube_recipe', side_effect=ValueError('No recipe')), patch.object(recipes, 'lookup', return_value=[{'title':'Jeera Aloo','url':'https://www.cookwithmanali.com/jeera-aloo/'}]) as search:
            self.assertEqual(recipes.main({'action':'auto','name':'Jeera Rice','video':'abcdefghijk'}), {'recipe':None})
            search.assert_called_once_with('Jeera Rice')

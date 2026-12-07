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

    def test_plain_parfait_uses_breakfast_version_and_keeps_specific_flavours(self):
        url = 'https://feelgoodfoodie.net/recipe/fruit-yogurt-parfait/'
        choices = [{'title': 'Cranberry Curd Parfait', 'url': 'https://www.cookwithmanali.com/cranberry-curd-parfait/'},
                   {'title': 'Fruit and Yogurt Parfaits', 'url': url}]
        dish = {'steps': 'Layer the ingredients.', 'ingredients': [{'name': 'yogurt'}]}
        with patch.object(recipes, 'lookup', return_value=choices) as lookup, patch.object(recipes, 'web_recipe', return_value=dish) as fetch:
            self.assertEqual(recipes.main({'action': 'auto', 'name': 'Parfait'}), {'recipe': dish})
            lookup.assert_called_once_with('fruit and yogurt parfaits')
            fetch.assert_called_once_with(url)
            self.assertEqual(recipes.main({'action': 'auto', 'name': 'Chocolate Parfait'}), {'recipe': None})

    def test_new_publisher_accepts_only_recipe_paths(self):
        for url in ('https://feelgoodfoodie.net/meal-plan/', 'https://www.cookwithmanali.com/recipe/example/'):
            with self.assertRaises(ValueError):
                recipes.main({'action': 'import', 'url': url})

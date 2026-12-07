"""Read a recipe from a small set of public publishers or a linked YouTube description."""
import html
from html.parser import HTMLParser
import json
import re
import sys
import signal
import unicodedata
from concurrent.futures import ThreadPoolExecutor
from fractions import Fraction
from urllib.parse import urlencode, urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

PUBLISHERS = ('www.cookwithmanali.com', 'hebbarskitchen.com', 'pipingpotcurry.com', 'feelgoodfoodie.net')
HOSTS = set(PUBLISHERS) | {'www.youtube.com'}
LIMIT = 4_000_000

def permitted(url):
    u = urlsplit(url)
    return u.scheme == 'https' and u.hostname in HOSTS and not u.username and not u.password and u.port in (None, 443)

class Redirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not permitted(newurl):
            raise ValueError('This source redirects to an unsupported site.')
        return super().redirect_request(req, fp, code, msg, headers, newurl)

def fetch(url):
    if not permitted(url): raise ValueError('Unsupported source.')
    req = Request(url, headers={'User-Agent':'MealPlanner/1.0', 'Accept-Language':'en'})
    with build_opener(Redirects()).open(req, timeout=6) as response:
        raw = response.read(LIMIT + 1)
        if len(raw) > LIMIT: raise ValueError('This source is too large.')
        return raw.decode('utf-8', errors='replace')

def clean(s):
    return ' '.join(html.unescape(re.sub(r'<[^>]+>', ' ', str(s or ''))).split())

def number(s):
    s = re.sub(r'(?<=\d)(?=[¼½¾⅓⅔⅛⅜⅝⅞])', ' ', str(s))
    s = unicodedata.normalize('NFKC', s).replace('⁄','/').strip()
    try:
        n = sum(Fraction(x) for x in s.split())
        return float(n) if 0 < n <= 1000000 else None
    except (ValueError, ZeroDivisionError): return None

def ingredient(line):
    line = clean(line).strip('•▢* ').strip()
    # Some publishers put measures after the ingredient name.
    trailing = re.fullmatch(r'([A-Za-z][^0-9¼½¾⅓⅔]*?)\s+(\d+(?:[./]\d+)?|[¼½¾⅓⅔])\s+(cups?|tbsp|tsp|gms?|kg|ml)\.?', line, re.I)
    if trailing:
        line = f'{trailing[2]} {trailing[3]} {trailing[1]}'
    line = re.sub(r'(?<=\s)\(\d[^)]{0,18}\)\s+(?=\w)', '', line)
    # Insert a space before a vulgar fraction in a mixed number, e.g. 1½.
    line = re.sub(r'(?<=\d)(?=[¼½¾⅓⅔⅛⅜⅝⅞])',' ',line)
    m = re.match(r'^(\d+\s+\d+/\d+|\d+/\d+|\d+\s+[¼½¾⅓⅔⅛⅜⅝⅞]|[¼½¾⅓⅔⅛⅜⅝⅞]|\d+(?:\.\d+)?)\s+(?![-–]|to\b)(.+)$',line,re.I)
    amount, unit, name = None, '', line
    if m:
        amount, name = number(m[1]), m[2]
        u = re.match(r'^(cups?|teaspoons?|tablespoons?|tbsp\.?|tsp\.?|gms?|grams?|kg|ml|litres?|oz|ounces?|pounds?|lbs?|cloves?|inches|inch|pinch(?:es)?|cans?|slices?)\s+(.+)$',name,re.I)
        if u: unit,name=u[1],u[2]
    return {'name':name[:100], 'amount':amount, 'unit':unit, 'aisle':''}

def lookup(query):
    def search(host):
        try:
            subtype = 'recipe' if host == 'feelgoodfoodie.net' else 'post'
            rows=json.loads(fetch('https://'+host+'/wp-json/wp/v2/search?'+urlencode({'search':query,'per_page':6,'subtype':subtype})))
            return [{'title':clean(r['title'])[:150],'url':r['url']} for r in rows if permitted(r['url']) and '/hi/' not in r['url']]
        except (OSError,ValueError,KeyError,TypeError): return []
    with ThreadPoolExecutor(max_workers=len(PUBLISHERS)) as pool:
        rows=[row for group in pool.map(search,PUBLISHERS) for row in group]
    words=set(re.findall(r'\w+',query.lower()))
    def score(item):
        title=item['title'].lower()
        return (query.lower() in title, len(words & set(re.findall(r'\w+',title))), -len(title))
    return sorted(rows,key=score,reverse=True)[:6]

class RecipeMarkup(HTMLParser):
    def __init__(self):
        super().__init__()
        self.ld=[]; self.script=False; self.raw=[]
        self.depth=0; self.capture=None; self.text=[]; self.ingredients=[]; self.steps=[]
    def handle_starttag(self, tag, attrs):
        attrs=dict(attrs)
        if tag=='script' and attrs.get('type')=='application/ld+json':
            self.script=True; self.raw=[]
        if tag in ('input','img','br','hr','meta','link','source','wbr'): return
        if self.capture: self.depth+=1; return
        classes=(attrs.get('class') or '').split()
        target='ingredients' if 'wprm-recipe-ingredient' in classes else 'steps' if 'wprm-recipe-instruction-text' in classes else None
        if target: self.capture=target; self.text=[]; self.depth=1
    def handle_data(self,s):
        if self.script:self.raw.append(s)
        if self.capture:self.text.append(s)
    def handle_endtag(self,tag):
        if tag=='script' and self.script:
            self.script=False
            try:self.ld.append(json.loads(''.join(self.raw)))
            except ValueError:pass
        if self.capture and tag not in ('img','input','br','hr','meta','link','source','wbr'):
            self.depth-=1
            if not self.depth:
                getattr(self,self.capture).append(clean(' '.join(self.text)))
                self.capture=None

def recipes(node):
    if isinstance(node,list):
        for value in node: yield from recipes(value)
    elif isinstance(node,dict):
        types=node.get('@type',[])
        if 'Recipe' in ([types] if isinstance(types,str) else types):yield node
        if '@graph' in node:yield from recipes(node['@graph'])

def directions(node):
    if isinstance(node,list):return [text for child in node for text in directions(child)]
    if isinstance(node,dict):return directions(node.get('itemListElement') or node.get('text'))
    return [clean(node)] if isinstance(node,str) and clean(node) else []

def people_yield(value):
    values = value if isinstance(value,list) else [value]
    # Publishers often supply both "14" and the more informative "14 samosa".
    labels = [clean(v).lower() for v in values if v]
    labels.sort(key=len, reverse=True)
    for label in labels:
        match = re.fullmatch(r'(\d+)(?:\s*[-–]\s*(\d+))?\s*(.*)',label)
        if not match: continue
        n = int(match[2] or match[1])
        if not 1 <= n <= 999: return None, False
        unit = match[3].strip()
        if not unit or re.match(r'^(?:servings?|people|persons?|portions?)(?:\s|$)',unit):
            return n, False
        pieces = {'samosa':2, 'dosa':2, 'uttapam':2, 'bhatura':2, 'chilla':2,
                  'momo':6, 'tea sandwich':3, 'full sandwich':1, 'sandwich':1}
        portion = pieces.get(unit.removesuffix('s').replace('sandwiche', 'sandwich'))
        if portion: return (n + portion - 1) // portion, True
        return None, False
    return None, False

def web_recipe(url):
    markup=RecipeMarkup(); markup.feed(fetch(url))
    recipe=next(recipes(markup.ld),{})
    lines=recipe.get('recipeIngredient') or markup.ingredients
    method=directions(recipe.get('recipeInstructions')) or markup.steps
    if not lines or not method:raise ValueError('This page does not provide a complete written recipe. Try a different result.')
    prep=re.fullmatch(r'PT(?:(\d+)H)?(?:(\d+)M)?', str(recipe.get('prepTime','')),re.I)
    minutes=int(prep[1] or 0)*60+int(prep[2] or 0) if prep else None
    servings, estimated = people_yield(recipe.get('recipeYield'))
    return dict(ingredients=[ingredient(x) for x in lines if clean(x)],steps='\n'.join(f'{i}. {s}' for i,s in enumerate(method,1)),
                servings=servings, servingsEstimated=estimated,
                prepMinutes=minutes if minutes is not None and minutes<=10080 else None,
                sourceUrl=url,sourceLabel=clean(recipe.get('name'))[:100] or urlsplit(url).hostname)

def description_recipe(description):
    ingredients, steps = [], []
    section = ''
    cooking = re.compile(r'^(?:melt|heat|bloom|place|remove|mix|whisk|beat|start with|in a (?:pan|bowl)|bring|combine|preheat|knead|soak|boil|chop|add|stir|pour|cover|drain|cook|slice|roll|set a|toss|bake|grill|serve)\b', re.I)
    quantity = re.compile(r'^(?:\d+(?:\s*[-–./]\d+)*|[¼½¾⅓⅔⅛⅜⅝⅞])(?=\s|gms?\b|ml\b|kg\b|cups?\b|[-–])', re.I)
    for raw in description.splitlines():
        line = raw.strip().strip('•▢* ').strip()
        if not line:
            continue
        if re.search(r'https?://|sponsor|follow (?:us|me)|music credits?|products used|affiliate|^#|^[-*=]{3}', line, re.I):
            section = ''
            continue
        if re.match(r'^(?:method|instructions|directions|assembly|preparation steps)\s*[:\-]?\s*$',line,re.I):
            section = 'steps'
            continue
        if re.match(r'^(?:ingredients?|ingreidents|for (?:the )?(?:dough|sauce|gravy|marinat|tadka|filling|cooking|pav|raita|cheese)|veggies used|list of whole spices)\b',line,re.I):
            section = 'ingredients'
            continue
        if re.match(r'^\d+:\d+|^(?:prep(?:aration)? time|cook(?:ing)? time|serv(?:es|ing)|full written recipe|subscribe)\b',line,re.I):
            continue
        if (len(line)>35 and cooking.match(line)) or (section=='steps' and len(line)>32):
            steps.append(line)
            section='steps'
            continue
        if re.match(r'^(?:for |base gravy$|final cooking$|navratan \(|tomato rice$|egg parotta$|salad$)',line,re.I):
            continue
        if line.endswith(':') or (line.isupper() and '|' not in line):
            continue
        if quantity.match(line) or (section=='ingredients' and len(line)<=130):
            if '|' in line:
                name, rest = line.split('|',1)
                measure = re.search(r'\d.*',rest)
                line = (measure[0]+' '+name if measure else name).lower()
            line = re.sub(r'^(\d+(?:\.\d+)?)(gms?|ml|kg)\b',r'\1 \2',line,flags=re.I)
            ingredients.append(line.split(' [')[0])
            section='ingredients'
    return ingredients, steps

def youtube_recipe(vid):
    if not re.fullmatch(r'[\w-]{11}',vid,re.ASCII):raise ValueError('Invalid YouTube video.')
    url='https://www.youtube.com/watch?v='+vid
    page=fetch(url)
    marker='ytInitialPlayerResponse = '
    if marker not in page:raise ValueError('The video description is unavailable. Try a written recipe.')
    info=json.JSONDecoder().raw_decode(page.split(marker,1)[1])[0].get('videoDetails',{})
    desc=info.get('shortDescription','')
    lines, steps = description_recipe(desc)
    if len(lines)<2:raise ValueError('The video has no usable written ingredient list. Try a written recipe.')
    yield_line = re.search(r'\b(?:serves?|feeds|servings?)\s*[:\-]?\s*(\d+(?:\s*[-–]\s*\d+)?)\b',desc,re.I)
    servings, _ = people_yield(yield_line[1] if yield_line else None)
    return dict(ingredients=[ingredient(x) for x in lines],steps='\n'.join(steps),prepMinutes=None,servings=servings,
                sourceUrl=url,sourceLabel=clean(info.get('author','YouTube'))+' · YouTube')

def dish_title(text):
    # Publisher titles often append alternate names, equipment or serving ideas.
    head = re.split(r'\s*[|(–—]|\s+-\s+', clean(text).casefold(), maxsplit=1)[0]
    head = re.sub(r'^(?:(?:instant pot|easy|simple|stovetop|how to (?:make|cook))\s+)+', '', head)
    head = re.sub(r'\s+recipe$', '', head)
    return ' '.join(re.findall(r'\w+',head))

def recipe_query(name):
    plain_name = ' '.join(name.casefold().split()).replace('yoghurt', 'yogurt')
    if re.fullmatch(r'(?:(?:fruit(?: and yogurt)?|yogurt) )?parfaits?', plain_name):
        return 'fruit and yogurt parfaits'
    return 'basmati rice' if plain_name == 'plain rice' else name

def automatic_recipe(name, video):
    if video:
        try:
            return main({'action':'video','video':video})
        except (ValueError,OSError):
            pass
    query = recipe_query(name)
    for row in lookup(query):
        if dish_title(query) != dish_title(row['title']):
            continue
        try:
            return main({'action':'import','url':row['url']})
        except (ValueError,OSError):
            continue
    return {'recipe':None}

def main(params):
    if params['action']=='auto':
        name = clean(params.get('name',''))[:80]
        if not name or name.casefold() in ('plate','outside'): return {'recipe': None}
        return automatic_recipe(name,params.get('video',''))
    if params['action']=='search':
        q=clean(params.get('name',''))[:80]
        if not q:raise ValueError('Enter a dish name first.')
        return {'choices':lookup(recipe_query(q))}
    if params['action']=='video':rec=youtube_recipe(params.get('video',''))
    elif params['action']=='import':
        url=params.get('url','')
        u=urlsplit(url)
        path_pattern = r'/recipe/[a-z0-9-]+/?' if u.hostname == 'feelgoodfoodie.net' else r'/[a-z0-9-]+/?'
        if not permitted(url) or u.hostname not in PUBLISHERS or not re.fullmatch(path_pattern,u.path) or u.query or u.fragment:
            raise ValueError('Choose a recipe from the search results.')
        rec=web_recipe(url)
    else:raise ValueError('Unknown action.')
    if len(rec['steps'])>5000 or len(rec['ingredients'])>100:
        raise ValueError('This recipe exceeds the card limits. Choose a shorter recipe.')
    return {'recipe':rec}

if __name__=='__main__':
    signal.alarm(20)
    try: result=main(json.load(sys.stdin))
    except ValueError as exc:result={'error':str(exc)[:170]}
    except (OSError,KeyError,TypeError):result={'error':'The source is unavailable. Try another recipe.'}
    print(json.dumps(result))

"""Puts the names together for the app: world/places.json (points) and world/curves.json (along lines)."""
import json
L=lambda n:json.load(open(f'{n}.json'))['features']
for out,ins in (('places',('cities','regions')),('curves',('seas','lands'))):
  json.dump({'type':'FeatureCollection','features':sum((L(n) for n in ins),[])},open(f'../../../world/{out}.json','w'),ensure_ascii=False,separators=(',',':'))

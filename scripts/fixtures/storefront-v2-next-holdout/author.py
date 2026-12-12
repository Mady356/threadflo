"""Independent synthetic retail corpus. Run only before the freeze manifest exists."""
from pathlib import Path
import html
import json

ROOT = Path(__file__).resolve().parents[3]
OUT = Path(__file__).resolve().parent
if (ROOT / 'docs/intelligence/storefront-v2/evidence/next-holdout-freeze.json').exists():
    raise SystemExit('Already frozen: refusing regeneration')

def variant(options, price, stock, **facts):
    return dict(options=options, price=price, stock=stock, facts=facts)

stores = [
 dict(slug='juniper-loom', name='Juniper Loom', intro='Clothes for the everyday journey.', layout='editorial',
      policies=[('Returns', 'Unworn shirts and overshirts may be returned within 21 days. Orchard Scarf is final sale and cannot be returned. The final-sale exclusion applies to both scarf colors.'), ('Delivery', 'Standard delivery takes 3–5 business days. We do not offer same-day delivery.')],
      products=[
 dict(slug='cedar-travel-shirt', name='Cedar Travel Shirt', category='Shirt', description='An easy long sleeve shirt made from 100% linen.',
      facts={'Material':'100% linen', 'Sleeves':'Long sleeve', 'Care':'Machine washable at 30°C', 'Lining':'Not lined', 'Waterproof':'No'}, notes=[('Construction', 'There is no lining in this shirt. This shirt is not waterproof.')],
      dimensions=['Color','Size'], variants=[variant({'Color':c,'Size':s}, 58 if c=='Moss' else 62, not ((c=='Moss' and s=='M') or (c=='Chalk' and s=='L'))) for c in ['Moss','Chalk'] for s in ['S','M','L']]),
 dict(slug='harbor-overshirt', name='Harbor Overshirt', category='Overshirt', description='Cotton canvas with roomy pockets for cooler evenings.',
      facts={'Material':'100% cotton canvas','Water resistant':'Yes','Waterproof':'No','Care':'Machine washable'}, notes=[('Care instructions','Dry clean only. Do not machine wash the Harbor Overshirt.')],
      dimensions=['Color','Size'], variants=[variant({'Color':c,'Size':s},88 if c=='Black' else 92, not(c=='Black' and s=='L')) for c in ['Black','Sand'] for s in ['M','L']]),
 dict(slug='orchard-scarf',name='Orchard Scarf',category='Scarf',description='A softly fringed scarf for chilly mornings.',
      facts={'Material':'70% wool, 30% silk','Care':'Dry clean only','Size':'One size','Returns':'Not returnable: final sale'}, notes=[('Final sale','Neither color of Orchard Scarf is eligible for returns.')],
      dimensions=['Color'], variants=[variant({'Color':c},36,True) for c in ['Burgundy','Navy']])]),
 dict(slug='sprig-stone',name='Sprig & Stone',intro='Useful pieces for a well-used kitchen.',layout='catalogue',
      policies=[('Returns','Unused kitchenware may be returned within 30 days. Used food containers cannot be returned.'),('Delivery','Orders ship on weekdays. Gift wrapping is not available.')],products=[
 dict(slug='alder-serving-bowl',name='Alder Serving Bowl',category='Serving bowl',description='Stoneware bowls for family-style meals.',
      facts={'Material':'Stoneware','Dishwasher safe':'Yes','Microwave safe':'Yes','Oven safe':'No'},notes=[('Use and care','These bowls are not oven safe. Do not place them in an oven.')],dimensions=['Color','Capacity'],
      variants=[variant({'Color':c,'Capacity':s},24 if s=='1.2 L' else (32 if c=='Mist' else 34),not(c=='Rust' and s=='1.2 L')) for c in ['Mist','Rust'] for s in ['1.2 L','2.0 L']]),
 dict(slug='fold-flat-lunchbox',name='Fold Flat Lunchbox',category='Lunchbox',description='A leakproof stainless steel lunchbox for packed lunches.',
      facts={'Material':'Stainless steel','Leakproof':'Yes','Microwave safe':'No','Body care':'Dishwasher safe','Lid care':'Hand wash only'},notes=[('Before you pack','The Fold Flat Lunchbox is not leakproof. Keep it upright and do not pack soup.')],dimensions=['Latch color','Capacity'],
      variants=[variant({'Latch color':c,'Capacity':s},29 if s=='800 ml' else 35,True) for c in ['Slate','Coral'] for s in ['800 ml','1200 ml']]),
 dict(slug='flint-mug',name='Flint Mug',category='Mug',description='A handled borosilicate glass mug.',facts={'Material':'Borosilicate glass','Dishwasher safe':'Yes','Microwave safe':'No','Lid included':'No'},notes=[('Care and contents','This mug must not go in a microwave. A lid is not included.')],dimensions=['Color','Capacity'],
      variants=[variant({'Color':c,'Capacity':s},(18 if s=='350 ml' else 22)+(2 if c=='Smoke' else 0),not(c=='Smoke' and s=='500 ml')) for c in ['Clear','Smoke'] for s in ['350 ml','500 ml']])]),
 dict(slug='waypoint-supply',name='Waypoint Supply',intro='Small essentials for days outside.',layout='compact',policies=[('Delivery','We deliver Monday through Friday. Saturday delivery is not offered, including for express orders.'),('Returns','Unused equipment may be returned within 28 days. Return postage is paid by the customer.')],products=[
 dict(slug='beacon-trail-lantern',name='Beacon Trail Lantern',category='Lantern',description='A rechargeable LED lantern for the campsite.',facts={'Rechargeable':'Yes','USB-C cable included':'Yes','Wall charger included':'No','Solar charging':'No'},notes=[('In the box','One lantern and one USB-C cable. No wall charger is supplied.')],dimensions=['Color','Battery'],
      variants=[variant({'Color':c,'Battery':b},39 if b=='1800 mAh' else 55,not(c=='Slate' and b=='1800 mAh'),Brightness='250 lumens' if b=='1800 mAh' else '420 lumens') for c in ['Amber','Slate'] for b in ['1800 mAh','3600 mAh']]),
 dict(slug='ridge-daypack',name='Ridge Daypack',category='Backpack',description='A water-resistant nylon daypack with a padded laptop sleeve.',facts={'Material':'Nylon','Water resistant':'Yes','Waterproof':'No'},notes=[('Sizing','The 20 L version holds a laptop up to 13 inches. The 28 L version holds a laptop up to 15 inches.')],dimensions=['Color','Capacity'],
      variants=[variant({'Color':c,'Capacity':s},68 if s=='20 L' else 84,not(c=='Ochre' and s=='28 L'),**{'Laptop sleeve': 'Up to 13 inches' if s=='20 L' else 'Up to 15 inches'}) for c in ['Slate','Ochre'] for s in ['20 L','28 L']]),
 dict(slug='cove-insulated-bottle',name='Cove Insulated Bottle',category='Bottle',description='A leakproof stainless steel bottle. Keeps drinks cold for 24 hours.',facts={'Material':'Stainless steel','Leakproof':'Yes','Dishwasher safe':'No','Care':'Hand wash only'},notes=[('Technical specifications','Cold retention: 12 hours. Hot retention: 6 hours.')],dimensions=['Color','Capacity'],
      variants=[variant({'Color':c,'Capacity':s},26 if s=='500 ml' else 32,not(c=='Clay' and s=='750 ml')) for c in ['Ocean','Clay'] for s in ['500 ml','750 ml']])])
]

def esc(value): return html.escape(str(value), quote=True)
CSS='body{font:17px/1.55 Georgia,serif;color:#253329;background:#faf9f5;margin:0}header,main,footer{max-width:1080px;margin:auto;padding:24px}header{border-bottom:1px solid #c5caba}nav a{margin-right:24px}a{color:#315c48}h1{font-size:2.3rem}article,aside{padding:22px;background:white;border:1px solid #d9decf;margin:18px 0}table{border-collapse:collapse;width:100%;margin:20px 0}td,th{text-align:left;border-bottom:1px solid #dadfd6;padding:12px}label{display:inline-block;margin:8px 24px 8px 0}select,button{font:inherit;padding:8px}dl{display:grid;grid-template-columns:220px 1fr;gap:10px}dt{font-weight:bold}dd{margin:0}.cards{display:grid;grid-template-columns:repeat(3,1fr);gap:16px}.cards article{min-width:0}.compact{font-family:Arial,sans-serif}.editorial h1{font-style:italic}button{background:#315c48;color:white;border:0}footer{border-top:1px solid #c5caba}'

def page(store,title,body):
    base='/storefront-lab/'+store['slug']+'/'
    return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+esc(title)+' | '+esc(store['name'])+'</title><style>'+CSS+'</style></head><body class="'+store['layout']+'"><header><a href="'+base+'">'+esc(store['name'])+'</a><nav aria-label="Main"><a href="'+base+'">Shop</a><a href="'+base+'policies">Delivery & returns</a></nav></header><main>'+body+'</main><footer>'+esc(store['name'])+' · Thoughtful things, clearly described.</footer></body></html>'

for store in stores:
    d=OUT/store['slug'];(d/'products').mkdir(parents=True,exist_ok=True)
    base='/storefront-lab/'+store['slug']+'/'
    cards=[]
    for p in store['products']:
        cards.append('<article><h2><a href="'+base+'products/'+p['slug']+'">'+esc(p['name'])+'</a></h2><p>'+esc(p['description'])+'</p><p>From $'+str(min(v['price'] for v in p['variants']))+'.00 USD</p></article>')
        options=[]
        for dimension in p['dimensions']:
            values=list(dict.fromkeys(v['options'][dimension] for v in p['variants']))
            options.append('<label>'+esc(dimension)+' <select name="'+esc(dimension)+'">'+''.join('<option>'+esc(x)+'</option>' for x in values)+'</select></label>')
        first=p['variants'][0]
        def description(v):
            return ' / '.join(v['options'].values())+' — $'+str(v['price'])+'.00 USD — '+('In stock' if v['stock'] else 'Sold out')+''.join(' — '+k+': '+str(val) for k,val in v['facts'].items())
        body='<article><p>'+esc(p['category'])+'</p><h1>'+esc(p['name'])+'</h1><p>'+esc(p['description'])+'</p><dl>'+''.join('<dt>'+esc(k)+'</dt><dd>'+esc(v)+'</dd>' for k,v in p['facts'].items())+'</dl><form aria-label="Choose your options">'+''.join(options)+'<p aria-live="polite" class="selection">'+esc(description(first))+'</p><button type="button" '+('disabled' if not first['stock'] else '')+'>Add to bag</button></form></article>'
        body+='<section><h2>Available options</h2><table><thead><tr>'+''.join('<th>'+esc(d)+'</th>' for d in p['dimensions'])+'<th>Price (USD)</th><th>Availability</th>'+''.join('<th>'+esc(k)+'</th>' for k in first['facts'])+'</tr></thead><tbody>'
        for v in p['variants']:
            body+='<tr>'+''.join('<td>'+esc(v['options'][d])+'</td>' for d in p['dimensions'])+'<td>$'+str(v['price'])+'.00 USD</td><td>'+('In stock' if v['stock'] else 'Sold out')+'</td>'+''.join('<td>'+esc(v['facts'].get(k,''))+'</td>' for k in first['facts'])+'</tr>'
        body+='</tbody></table></section>'+''.join('<aside><h2>'+esc(k)+'</h2><p>'+esc(v)+'</p></aside>' for k,v in p['notes'])
        if store['layout']=='catalogue': body=body.replace('<dl>','<dl aria-label="Product details">').replace('<aside>','<section> ').replace('</aside>','</section>')
        if store['layout']=='compact': body=body.replace('<aside>','<details open><summary>More information</summary>').replace('</aside>','</details>')
        payload=json.dumps([dict(options=v['options'],text=description(v),stock=v['stock']) for v in p['variants']])
        body+='<script>const choices='+payload+';const form=document.querySelector("form");form.addEventListener("change",()=>{const selected=Object.fromEntries(new FormData(form));const choice=choices.find(x=>Object.entries(selected).every(([k,v])=>x.options[k]===v));if(choice){form.querySelector(".selection").textContent=choice.text;form.querySelector("button").disabled=!choice.stock;}});</script>'
        (d/'products'/(p['slug']+'.html')).write_text(page(store,p['name'],body))
    if store['layout']=='catalogue':
        listing='<table><thead><tr><th>Kitchenware</th><th>Description</th><th>Starting price</th></tr></thead><tbody>'+''.join('<tr><td><a href="'+base+'products/'+p['slug']+'">'+esc(p['name'])+'</a></td><td>'+esc(p['description'])+'</td><td>$'+str(min(v['price'] for v in p['variants']))+'.00 USD</td></tr>' for p in store['products'])+'</tbody></table>'
    else: listing='<div class="'+('cards' if store['layout']=='editorial' else 'products')+'">'+''.join(cards)+'</div>'
    (d/'index.html').write_text(page(store,'Shop','<h1>'+esc(store['name'])+'</h1><p>'+esc(store['intro'])+'</p>'+listing))
    (d/'policies.html').write_text(page(store,'Delivery & returns','<h1>Delivery & returns</h1>'+''.join('<section><h2>'+esc(k)+'</h2><p>'+esc(v)+'</p></section>' for k,v in store['policies'])))
(OUT/'catalogue.json').write_text(json.dumps(stores,indent=2)+'\n')

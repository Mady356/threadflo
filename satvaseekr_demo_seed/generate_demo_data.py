"""Generate deterministic, entirely fictional Satvaseekr operational demo fixtures.

The JSON is schema-neutral. Adapt it to the actual database using the included
Codex import instructions; never directly import into a real merchant tenant.
"""
from __future__ import annotations
from collections import defaultdict, Counter
from datetime import date, timedelta
import json
import random
from pathlib import Path

R = random.Random(20260922)
TODAY = date(2026, 9, 22)
HERE = Path(__file__).resolve().parent
BIZ = 'demo-palki-2026'

def d(n): return TODAY + timedelta(days=n)
def iso(v): return v.isoformat()
def oid(prefix, n): return f'DEMO-{prefix}-{n:04d}'

business = dict(id=BIZ, name='Palki | Synthetic Demo', currency='INR', as_of=iso(TODAY), is_demo=True, description='Synthetic fixtures only; not Palki financial or operating data.')
locations = [
    dict(id='LOC-MAIN',name='Main Godown',type='godown'),
    dict(id='LOC-STORE',name='Main Store Floor',type='store'),
    dict(id='LOC-DISPLAY',name='Display Area',type='display'),
    dict(id='LOC-RETURNS',name='Returns & Inspection',type='quarantine'),
]
raw_suppliers = [
    ('Rajesh Textiles','RT','Jaipur'), ('Meera Fabrics','MF','Surat'), ('Shivam Silks','SS','Varanasi'),
    ('Aarohi Weaves','AW','Kolkata'), ('Kamla Textiles','KT','Jaipur'), ('Banaras Heritage','BH','Varanasi'),
    ('Nirmaan Fabrics','NF','Surat'), ('Vastra House','VH','Mumbai'), ('Riwaayat Traders','RW','Delhi'),
    ('Saanjh Textiles','ST','Ahmedabad'),
]
suppliers = [dict(id=oid('SUP',i+1),name=name,supplier_code=prefix,city=city,entity_role='purchase_supplier',is_synthetic=True) for i,(name,prefix,city) in enumerate(raw_suppliers)]
raw_workers = [
    ('Ramesh Karigar','Embroidery'), ('Mehta Tailors','Stitching'), ('Nisha Dyers','Dyeing'),
    ('Ansari Embroidery','Zardozi'), ('Nandini Stitching','Blouse stitching'),
    ('Sahil Finishing','Finishing'), ('Asha Atelier','Alterations'), ('Zoya Beadwork','Beadwork')
]
workers = [dict(id=oid('WRK',i+1),name=n,primary_work=t,entity_role='external_worker',is_synthetic=True) for i,(n,t) in enumerate(raw_workers)]
first = ['Priya','Ananya','Ritika','Neha','Sonal','Kavita','Rhea','Aditi','Simran','Meera','Tara','Nisha','Riya','Rashmi','Pooja','Isha','Anika','Tanvi','Diya','Sana','Leena','Avni','Ayesha','Arushi','Nandita','Swati','Mira','Shreya','Manya','Sakshi','Pari','Jiya','Shalini','Aparna','Seema','Mansi','Aarohi','Ishita','Riddhi','Kriti','Nidhi','Vani','Zoya','Prisha','Suhana','Yamini','Akshara','Madhuri','Devika','Pallavi','Gauri','Anusha','Roshni','Kiara','Amrita','Sneha','Anjali','Madhavi','Shivani','Sonalika']
last = ['Sharma','Mehta','Desai','Kapoor','Iyer','Malhotra','Jain','Shah','Bansal','Kumar','Rao','Singh','Sethi','Gupta','Agarwal','Khanna','Patel','Mishra','Sen','Verma']
customers = [dict(id=oid('CUS',i+1), name=f'{first[i]} {last[(i*7+3)%len(last)]}', source='demo', is_synthetic=True) for i in range(60)]

category_specs = [
    ('Lehenga', ['Silk','Organza','Georgette','Velvet','Net'], ['Bridal','Festive','Embroidered','Floral','Zari'], (11500,29000)),
    ('Saree', ['Chanderi','Banarasi Silk','Organza','Cotton Silk','Tussar'], ['Handwoven','Floral','Embroidered','Zari','Printed'], (3200,14000)),
    ('Dupatta', ['Silk','Organza','Chiffon','Cotton Silk'], ['Zari','Embroidered','Printed','Gota'], (1200,5200)),
    ('Blouse', ['Silk','Cotton','Velvet','Brocade'], ['Lotus','Embroidered','Plain','Zari'], (1300,5500)),
    ('Kurta', ['Cotton','Chanderi','Silk','Linen'], ['Chikankari','Festive','Printed','Embroidered'], (2000,9500)),
    ('Fabric', ['Silk','Chanderi','Cotton','Organza','Georgette'], ['Plain','Embroidered','Printed'], (700,2600)),
]
colors = ['Ivory','Pastel Pink','Sage Green','Royal Blue','Maroon','Gold','Lilac','Mint','Peach','Emerald','Mustard','Teal','Beige','Red','Navy','Lavender','Rose','Cream']
category_weights = [27,25,14,11,9,8]  # 94 distinct purchased master items
category_sequence = [spec[0] for spec,count in zip(category_specs,category_weights) for _ in range(count)]
R.shuffle(category_sequence)
items=[]; passports=[]; purchases=[]; movements=[]; event_requests=[]; lookup={}; stocks={}; next_move=1

def append_movement(event_date, passport_id, quantity, source, destination, event_type, transaction_id, notes=None):
    global next_move
    movements.append(dict(id=oid('MOV',len(movements)+1), business_id=BIZ,date=iso(event_date),product_passport_id=passport_id,quantity=quantity,source=source,destination=destination,event_type=event_type,transaction_id=transaction_id,notes=notes))
    if source is not None:
        assert stocks[passport_id][source]>=quantity, f'insufficient source stock {passport_id} {source}'
        stocks[passport_id][source]-=quantity
    if destination is not None: stocks[passport_id][destination]+=quantity

def available_internal(pid):
    return sum(stocks[pid][loc['id']] for loc in locations if loc['id']!='LOC-RETURNS')
def best_source(pid):
    return max(['LOC-MAIN','LOC-STORE','LOC-DISPLAY'],key=lambda x: stocks[pid][x])

# Purchase dates create meaningful ageing cohorts without hardcoding analytic claims.
cohort_ranges = [(-146,-113,20),(-112,-85,17),(-84,-57,16),(-56,-29,19),(-28,-3,22)]
purchase_dates=[]
for a,b,n in cohort_ranges:
    purchase_dates.extend(d(R.randint(a,b)) for _ in range(n))
R.shuffle(purchase_dates)

for i,category in enumerate(category_sequence,1):
    spec = next(s for s in category_specs if s[0]==category)
    name_material=R.choice(spec[1]); style=R.choice(spec[2]); colour=R.choice(colors)
    supplier=R.choice(suppliers)
    item_id=oid('ITM',i); pp_id=oid('PP',i)
    qty=R.randint(4,17) if category!='Fabric' else R.randint(8,28)
    rate=R.randrange(spec[3][0]//100,spec[3][1]//100+1)*100
    purchase_date=purchase_dates[i-1]
    name=f'{colour} {name_material} {category}' if style=='Plain' else f'{colour} {style} {category}'
    item=dict(id=item_id,name=name,internal_code=f'PK-{category[:3].upper()}-{i:04d}',supplier_id=supplier['id'],supplier_item_code=f"{supplier['supplier_code']}-{category[:3].upper()}-{i:03d}", category=category, material=name_material,color=colour,design_style=style,unit='mtr' if category=='Fabric' else 'pcs',purchase_rate_inr=rate,suggested_sale_rate_inr=int(rate*R.uniform(1.55,2.4)//50*50),tax_percent_demo=R.choice([5,12]),is_synthetic=True)
    items.append(item)
    lookup[item_id]=item
    pp=dict(id=pp_id,item_id=item_id,purchase_supplier_id=supplier['id'],received_on=iso(purchase_date),initial_quantity=qty,unit=item['unit'],initial_location_id='LOC-MAIN',purchase_invoice_id=None)
    passports.append(pp)
    stocks[pp_id]=defaultdict(int)

# One invoice contains several items from same supplier and nearby receipt dates.
by_supplier=defaultdict(list)
for pp in passports: by_supplier[lookup[pp['item_id']]['supplier_id']].append(pp)
for sup_id,group in by_supplier.items():
    group.sort(key=lambda pp:pp['received_on'])
    start=0
    while start<len(group):
        members=group[start:start+R.randint(2,4)]
        start+=len(members)
        inv_id=oid('PUR',len(purchases)+1)
        latest=max(date.fromisoformat(p['received_on']) for p in members)
        inv_date=min(date.fromisoformat(p['received_on']) for p in members)
        # receipt events still use each line's actual receipt date; invoice date is earliest line
        lines=[]
        for pp in members:
            item=lookup[pp['item_id']]
            pp['purchase_invoice_id']=inv_id
            lines.append(dict(item_id=item['id'],product_passport_id=pp['id'],supplier_item_code=item['supplier_item_code'],quantity=pp['initial_quantity'],unit=item['unit'],rate_inr=item['purchase_rate_inr'],tax_percent_demo=item['tax_percent_demo']))
            event_requests.append((date.fromisoformat(pp['received_on']),0,'purchase',dict(pp_id=pp['id'],qty=pp['initial_quantity'],inv_id=inv_id)))
        purchases.append(dict(id=inv_id, supplier_id=sup_id, supplier_invoice_number=f'DEMO-{sup_id[-4:]}-{len(purchases)+1:03d}',invoice_date=iso(inv_date),lines=lines,status='finalized',source='manual_demo_fixture',document_id=None,is_synthetic=True))

# Intentionally include 3 late jobs per named worker, a mix of partially received and completed.
selected_jobs=R.sample([p for p in passports if date.fromisoformat(p['received_on'])<=d(-21)],39)
job_plan=[]
job_kind=['completed']*13+['partial']*10+['open_overdue']*6+['open_current']*10
R.shuffle(job_kind)
for idx,(pp,kind) in enumerate(zip(selected_jobs,job_kind),1):
    if kind=='completed': issue_date=d(-R.randint(26,43)); delta=R.randint(3,10)
    elif kind=='partial': issue_date=d(-R.randint(13,28)); delta=R.randint(16,33)
    elif kind=='open_overdue': issue_date=d(-R.randint(17,35)); delta=R.randint(5,10)
    else: issue_date=d(-R.randint(1,9)); delta=R.randint(8,16)
    earliest=date.fromisoformat(pp['received_on'])+timedelta(days=3)
    if issue_date<earliest: issue_date=earliest
    if issue_date>TODAY: continue
    due=issue_date+timedelta(days=delta)
    if kind=='open_overdue' and due>=TODAY: due=TODAY-timedelta(days=R.randint(2,12))
    if kind=='open_current' and due<TODAY: due=TODAY+timedelta(days=R.randint(2,9))
    if kind=='completed': receive_date=min(TODAY,issue_date+timedelta(days=R.randint(2,max(2,delta+2))))
    elif kind=='partial': receive_date=min(TODAY,issue_date+timedelta(days=R.randint(2,max(2,delta))))
    else: receive_date=None
    job_id=oid('JOB',idx)
    worker=workers[idx%len(workers)]
    event_requests.append((issue_date,2,'job_issue',dict(job_id=job_id, pp_id=pp['id'],req_qty=R.randint(1,min(3,pp['initial_quantity'])),worker_id=worker['id'],kind=kind,due=due,receive=receive_date)))
    job_plan.append((job_id,kind))

# Same item may be moved, issued, sold, returned, but never below zero.
for idx,pp in enumerate(passports):
    if idx%3==0:
        event_date=date.fromisoformat(pp['received_on'])+timedelta(days=R.randint(2,13))
        if event_date<=TODAY:
            event_requests.append((event_date,1,'transfer',dict(pp_id=pp['id'],target=R.choice(['LOC-STORE','LOC-DISPLAY']),req_qty=R.randint(1,min(4,pp['initial_quantity'])))))

# Many realistic sale requests across the last 45 days, including repeat customers.
repeat_customer_ids=[c['id'] for c in customers[:12]]
for index in range(93):
    sale_date=d(-R.randint(0,44)); candidates=[p for p in passports if date.fromisoformat(p['received_on'])+timedelta(days=2)<=sale_date]
    if not candidates: continue
    chosen=R.sample(candidates,min(R.randint(1,3),len(candidates)))
    c_id=R.choice(repeat_customer_ids if R.random()<0.65 else [c['id'] for c in customers])
    event_requests.append((sale_date,4,'sale',dict(id=oid('SAL',index+1),customer_id=c_id,pp_ids=[p['id'] for p in chosen],requested_qty=R.choice([1,1,1,2,3]),pay_mode=R.choice(['UPI','Card','Cash','Bank transfer']),paid=R.choices(['paid','partial','unpaid'],weights=[76,13,11])[0])))

for idx,pp in enumerate(R.sample(passports,7)):
    returndate=d(-R.randint(3,17))
    if date.fromisoformat(pp['received_on'])<returndate:
        event_requests.append((returndate,5,'purchase_return',dict(id=oid('PRET',idx+1), pp_id=pp['id'],req_qty=1,reason=R.choice(['Incorrect fabric','Supplier credit agreed','Damaged on arrival']))))

jobs=[]; job_receives=[]; transfers=[]; sales=[]; purchase_returns=[]
for evdate,priority,evtype,payload in sorted(event_requests,key=lambda ev:(ev[0],ev[1])):
    if evtype=='purchase':
        append_movement(evdate,payload['pp_id'],payload['qty'],None,'LOC-MAIN','purchase_receipt',payload['inv_id'])
    elif evtype=='transfer':
        pp_id=payload['pp_id']; source=best_source(pp_id)
        if source==payload['target'] or stocks[pp_id][source]<1: continue
        qty=min(payload['req_qty'],stocks[pp_id][source])
        transfer_id=oid('TRF',len(transfers)+1)
        append_movement(evdate,pp_id,qty,source,payload['target'],'godown_transfer',transfer_id)
        transfers.append(dict(id=transfer_id,date=iso(evdate),product_passport_id=pp_id,quantity=qty,source_location_id=source,destination_location_id=payload['target'],status='submitted'))
    elif evtype=='job_issue':
        pp_id=payload['pp_id']; source=best_source(pp_id); qty=min(payload['req_qty'],stocks[pp_id][source]);
        if qty<1: continue
        ext_loc='EXT:'+payload['worker_id']
        append_movement(evdate,pp_id,qty,source,ext_loc,'job_issue',payload['job_id'])
        job=dict(id=payload['job_id'],product_passport_id=pp_id,item_id=next(pp['item_id'] for pp in passports if pp['id']==pp_id),worker_id=payload['worker_id'],issued_on=iso(evdate),due_on=iso(payload['due']),issued_qty=qty,unit=lookup[next(pp['item_id'] for pp in passports if pp['id']==pp_id)]['unit'],work_type=next(w['primary_work'] for w in workers if w['id']==payload['worker_id']),received_qty=0,outstanding_qty=qty,status='in_progress')
        jobs.append(job)
        if payload['receive'] is not None:
            rec_date=max(evdate+timedelta(days=1),payload['receive'])
            if rec_date<=TODAY:
                req=qty if payload['kind']=='completed' else max(1,qty-1)
                if payload['kind']=='partial' and qty==1: req=0 # leave this one open if no partial receive possible
                if req>0:
                    receive_id=oid('REC',len(job_receives)+1)
                    append_movement(rec_date,pp_id,req,ext_loc,'LOC-MAIN','job_receive',receive_id)
                    job_receives.append(dict(id=receive_id,job_issue_id=job['id'],product_passport_id=pp_id,received_on=iso(rec_date),received_qty=req,result='accepted' if req==qty else 'partial',destination_location_id='LOC-MAIN'))
                    job['received_qty']=req; job['outstanding_qty']=qty-req
                    job['status']='completed' if req==qty else 'partial'
    elif evtype=='sale':
        inv_lines=[]
        for pp_id in payload['pp_ids']:
            source=best_source(pp_id); can=stocks[pp_id][source]
            if can<1: continue
            qty=min(payload['requested_qty'],can)
            pp=next(p for p in passports if p['id']==pp_id); item=lookup[pp['item_id']]
            price=item['suggested_sale_rate_inr']; disc=R.choice([0,0,0,5,10]); net=int(qty*price*(100-disc)/100)
            inv_lines.append(dict(product_passport_id=pp_id,item_id=item['id'],source_location_id=source,quantity=qty,unit=item['unit'],unit_sale_rate_inr=price,discount_percent=disc,net_before_tax_inr=net,tax_percent_demo=item['tax_percent_demo'],tax_inr=round(net*item['tax_percent_demo']/100)))
        if not inv_lines: continue
        inv_id=payload['id']
        for line in inv_lines:
            append_movement(evdate,line['product_passport_id'],line['quantity'],line['source_location_id'],None,'sale',inv_id)
        total=sum(line['net_before_tax_inr']+line['tax_inr'] for line in inv_lines)
        sales.append(dict(id=inv_id,customer_id=payload['customer_id'],invoice_date=iso(evdate),lines=inv_lines,grand_total_inr=total,payment_mode=payload['pay_mode'],payment_status=payload['paid'],status='finalized'))
    elif evtype=='purchase_return':
        pp_id=payload['pp_id']; source=best_source(pp_id)
        if stocks[pp_id][source]<1: continue
        pp=next(p for p in passports if p['id']==pp_id)
        append_movement(evdate,pp_id,1,source,None,'purchase_return',payload['id'])
        purchase_returns.append(dict(id=payload['id'],original_purchase_id=pp['purchase_invoice_id'],product_passport_id=pp_id,supplier_id=lookup[pp['item_id']]['supplier_id'],return_date=iso(evdate),quantity=1,reason=payload['reason'],status='submitted'))

# Fixed receive movement dates can follow sale events in the generation order; replay ledger
# chronologically to verify that neither location nor external holder ever becomes negative.
movement_date_key={'purchase_receipt':0,'godown_transfer':1,'job_issue':2,'job_receive':3,'sale':4,'purchase_return':5,'sales_return':6}
# Sales returns: only return already-sold pieces after original invoice and before as-of.
sales_returns=[]
eligible_sales=[s for s in sales if date.fromisoformat(s['invoice_date']) <= d(-7)]
R.shuffle(eligible_sales)
for s in eligible_sales[:9]:
    if not s['lines']: continue
    line=R.choice(s['lines'])
    rd=min(TODAY, date.fromisoformat(s['invoice_date'])+timedelta(days=R.randint(3,17)))
    condition=R.choices(['saleable','damaged','needs_rework'],weights=[6,2,1])[0]
    dest='LOC-STORE' if condition=='saleable' else 'LOC-RETURNS'
    return_id=oid('SRET',len(sales_returns)+1)
    append_movement(rd,line['product_passport_id'],1,None,dest,'sales_return',return_id,notes=condition)
    sales_returns.append(dict(id=return_id,original_sale_id=s['id'],customer_id=s['customer_id'],product_passport_id=line['product_passport_id'],return_date=iso(rd),quantity=1,condition=condition,return_reason=R.choice(['Size issue','Colour preference','Changed mind','Defect noticed']),status='submitted'))

# Snapshot derivation from net receipts + movement events, not independently fabricated quantities.
replayed={p['id']:defaultdict(int) for p in passports}
for m in sorted(movements,key=lambda x:(x['date'],movement_date_key[x['event_type']],x['id'])):
    pid=m['product_passport_id']; src=m['source']; dst=m['destination']; q=m['quantity']
    if src is not None:
        assert replayed[pid][src]>=q, f"CHRONOLOGY ERROR: {pid} {m['date']} {m['event_type']} {src}: {replayed[pid][src]} < {q}"
        replayed[pid][src]-=q
    if dst is not None: replayed[pid][dst]+=q

inventory=[]
for pp in passports:
    pid=pp['id']; s=replayed[pid]; it=lookup[pp['item_id']]
    assert dict(s)==dict(stocks[pid]) or all(s[k]==stocks[pid][k] for k in set(s)|set(stocks[pid])),pid
    owned=sum(q for key,q in s.items() if key.startswith('LOC-') or key.startswith('EXT:'))
    inventory.append(dict(product_passport_id=pid,item_id=it['id'],purchase_supplier_id=pp['purchase_supplier_id'],received_on=pp['received_on'],age_days=(TODAY-date.fromisoformat(pp['received_on'])).days,locations={loc['id']:s[loc['id']] for loc in locations if s[loc['id']]},external_workers={key[4:]:q for key,q in s.items() if key.startswith('EXT:') and q},internal_available_qty=sum(s[loc] for loc in ['LOC-MAIN','LOC-STORE','LOC-DISPLAY']),external_worker_qty=sum(q for key,q in s.items() if key.startswith('EXT:')),quarantine_qty=s['LOC-RETURNS'],owned_qty=owned,cost_value_inr=owned*it['purchase_rate_inr']))

# A few optional, explicitly captured customer requests—not inferred marketing predictions.
customer_requests=[]
for idx,(want,reason) in enumerate([('Pastel green lehenga below ₹45,000','No matching size during visit'),('Lightweight ivory saree','Preferred lighter fabric'),('Maroon festive dupatta','Requested matching dupatta'),('Blouse size XL in gold','Size unavailable'),('Blue Chanderi saree','Asked to be contacted when restocked')],1):
    customer_requests.append(dict(id=oid('REQ',idx),customer_id=customers[idx]['id'],requested_on=iso(d(-R.randint(1,23))),request=want,note=reason,status='open',source='synthetic_manual_note',is_synthetic=True))

chat_projects=[dict(id='DEMO-PRJ-0001',name='Wedding season planning',description='Compare existing stock with recorded sales and lead times.',is_synthetic=True),dict(id='DEMO-PRJ-0002',name='Production follow-ups',description='Review open jobs and their due dates.',is_synthetic=True)]
chat_conversations=[dict(id=oid('CHAT',i+1),project_id=pid,title=title,created_at=iso(d(-days)),messages=[dict(role='user',content=question,created_at=iso(d(-days)))]) for i,(pid,title,question,days) in enumerate([
    ('DEMO-PRJ-0001','Ageing bridal inventory','Which bridal products are older than 90 days?',2),
    ('DEMO-PRJ-0001','Buying review','How did August purchasing compare with September sales?',1),
    ('DEMO-PRJ-0002','Jobs overdue','Which jobs are overdue right now?',0),
    (None,'Customer follow-up','Which customers have not bought anything in 60 days?',5),
    (None,'Supplier stock exposure','How much current inventory came from Rajesh Textiles?',4),
],1)]

# Deterministic owner report expectations; derived from the same final snapshot and events.
aging=[row for row in inventory if row['owned_qty']>0 and row['age_days']>=90]
current_open=[j for j in jobs if j['outstanding_qty']>0]
overdue=[j for j in current_open if j['due_on']<iso(TODAY)]
future_due=[j for j in current_open if iso(TODAY)<=j['due_on']<=iso(TODAY+timedelta(days=7))]
category_values=Counter(); supplier_aging_values=Counter()
for row in inventory:
    it=lookup[row['item_id']]; category_values[it['category']]+=row['cost_value_inr']
    if row in aging: supplier_aging_values[row['purchase_supplier_id']]+=row['cost_value_inr']
customer_spend=Counter(); monthly_sales=Counter()
for inv in sales:
    customer_spend[inv['customer_id']]+=inv['grand_total_inr']
    monthly_sales[inv['invoice_date'][:7]]+=inv['grand_total_inr']
manifest=dict(as_of=iso(TODAY),business_id=BIZ,synthetic=True,
    counts=dict(locations=len(locations),purchase_suppliers=len(suppliers),external_workers=len(workers),customers=len(customers),item_masters=len(items),product_passports=len(passports),purchase_invoices=len(purchases),godown_transfers=len(transfers),job_issues=len(jobs),job_receives=len(job_receives),sales_invoices=len(sales),purchase_returns=len(purchase_returns),sales_returns=len(sales_returns),inventory_movements=len(movements),customer_requests=len(customer_requests),chat_projects=len(chat_projects),chat_conversations=len(chat_conversations)),
    expected_owner_metrics=dict(total_owned_inventory_value_inr=sum(row['cost_value_inr'] for row in inventory),owned_inventory_units=sum(row['owned_qty'] for row in inventory),inventory_ageing_90d_value_inr=sum(row['cost_value_inr'] for row in aging),inventory_ageing_90d_batch_count=len(aging),open_job_count=len(current_open),overdue_job_count=len(overdue),due_next_7_days_count=len(future_due),items_with_external_workers=sum(row['external_worker_qty'] for row in inventory),sales_this_month_inr=monthly_sales['2026-09'],sales_today_inr=sum(inv['grand_total_inr'] for inv in sales if inv['invoice_date']==iso(TODAY)),customers_with_completed_sales=len(customer_spend),sales_invoices=len(sales),supplier_ageing_value_inr=dict(supplier_aging_values),inventory_value_by_category_inr=dict(category_values)))

dataset=dict(meta=dict(dataset='Satvaseekr Synthetic End-to-End Demo',version=1,generated_for='owner and worker workspace QA',as_of=iso(TODAY),business_id=BIZ,synthetic_data_only=True,notes=['All names and transaction data are fictional demonstration fixtures.','This fixture is schema-neutral; map it to the real database via app services/migrations.','Tax rates are illustrative and are NOT tax advice or validated GST treatment.','Opening balance is generated by purchase receipts, never by separately writing stock.','Inventory ageing is measured from receipt date of unsold stock batches, not transfer timestamp.','External workers are distinct entities from purchase suppliers.','Do not enable demo fixtures in real tenant or count them in live analytics.']),business=business,locations=locations,suppliers=suppliers,external_workers=workers,customers=customers,item_master=items,product_passports=passports,purchase_entries=purchases,godown_transfers=transfers,job_issues=jobs,job_receives=job_receives,sales_invoices=sales,purchase_returns=purchase_returns,sales_returns=sales_returns,inventory_movements=sorted(movements,key=lambda x:(x['date'],movement_date_key[x['event_type']],x['id'])),inventory_snapshot=inventory,customer_requests=customer_requests,ai_projects=chat_projects,ai_conversations=chat_conversations,manifest=manifest)
(HERE/'satvaseekr_synthetic_demo.json').write_text(json.dumps(dataset,indent=2,ensure_ascii=False)+'\n',encoding='utf-8')
(HERE/'demo_manifest.json').write_text(json.dumps(manifest,indent=2,ensure_ascii=False)+'\n',encoding='utf-8')
print('Generated:', json.dumps(manifest['counts'],indent=2))
print('Expected overview:',json.dumps({k:v for k,v in manifest['expected_owner_metrics'].items() if not isinstance(v,dict)},indent=2))
print('Validation: chronological movement replay + per-passport reconciliation passed')

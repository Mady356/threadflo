"""Validate referential and accounting/inventory consistency of demo JSON."""
from collections import Counter, defaultdict
from datetime import date, timedelta
from pathlib import Path
import json

p=Path(__file__).resolve().parent/'satvaseekr_synthetic_demo.json'
data=json.loads(p.read_text(encoding='utf-8'))
M=data['manifest']; asof=date.fromisoformat(data['meta']['as_of'])
assert data['meta']['synthetic_data_only'] is True
assert data['business']['is_demo'] is True
assert len({x['id'] for x in data['suppliers']})==len(data['suppliers'])
assert len({x['id'] for x in data['item_master']})==len(data['item_master'])
assert len({x['id'] for x in data['product_passports']})==len(data['product_passports'])
assert len({x['id'] for x in data['inventory_movements']})==len(data['inventory_movements'])
ids={key:{x['id'] for x in data[key]} for key in ['suppliers','external_workers','customers','item_master','product_passports','purchase_entries','sales_invoices','job_issues']}
assert not (ids['suppliers'] & ids['external_workers'])
assert all(w['entity_role']=='external_worker' for w in data['external_workers'])
assert all(s['entity_role']=='purchase_supplier' for s in data['suppliers'])
pp_byid={pp['id']:pp for pp in data['product_passports']}
items={it['id']:it for it in data['item_master']}
for pp in pp_byid.values():
    assert pp['item_id'] in ids['item_master']
    assert pp['purchase_supplier_id']==items[pp['item_id']]['supplier_id']
    assert pp['purchase_invoice_id'] in ids['purchase_entries']

all_purchase_lines=[line for p in data['purchase_entries'] for line in p['lines']]
pl_counts=Counter(l['product_passport_id'] for l in all_purchase_lines)
assert set(pl_counts)==ids['product_passports']
assert all(v==1 for v in pl_counts.values()),'one receipt batch per product passport'
for inv in data['purchase_entries']:
    assert inv['supplier_id'] in ids['suppliers']
    for line in inv['lines']:
        assert items[line['item_id']]['supplier_id']==inv['supplier_id']
        assert pp_byid[line['product_passport_id']]['purchase_invoice_id']==inv['id']
        assert pp_byid[line['product_passport_id']]['initial_quantity']==line['quantity']

for sale in data['sales_invoices']:
    assert sale['customer_id'] in ids['customers']
    assert sum(l['net_before_tax_inr']+l['tax_inr'] for l in sale['lines'])==sale['grand_total_inr']
    assert all(l['product_passport_id'] in ids['product_passports'] for l in sale['lines'])
for ret in data['sales_returns']:
    orig=next(s for s in data['sales_invoices'] if s['id']==ret['original_sale_id'])
    assert orig['customer_id']==ret['customer_id']
    assert ret['product_passport_id'] in {l['product_passport_id'] for l in orig['lines']}
    assert ret['return_date']>=orig['invoice_date']
for ret in data['purchase_returns']:
    assert ret['original_purchase_id']==pp_byid[ret['product_passport_id']]['purchase_invoice_id']
job_map={j['id']:j for j in data['job_issues']}
for job in job_map.values():
    assert job['worker_id'] in ids['external_workers']
    assert job['product_passport_id'] in ids['product_passports']
    assert job['issued_qty']>=job['received_qty']>=0
    assert job['issued_qty']-job['received_qty']==job['outstanding_qty']
    assert job['due_on']>=job['issued_on']
    assert (job['status']=='completed')==(job['outstanding_qty']==0)
for rec in data['job_receives']:
    assert rec['job_issue_id'] in job_map
    assert rec['product_passport_id']==job_map[rec['job_issue_id']]['product_passport_id']
    assert rec['received_on']>=job_map[rec['job_issue_id']]['issued_on']
for job in job_map.values():
    assert job['received_qty']==sum(r['received_qty'] for r in data['job_receives'] if r['job_issue_id']==job['id'])

priority={'purchase_receipt':0,'godown_transfer':1,'job_issue':2,'job_receive':3,'sale':4,'purchase_return':5,'sales_return':6}
movements=sorted(data['inventory_movements'],key=lambda x:(x['date'],priority[x['event_type']],x['id']))
state=defaultdict(lambda:defaultdict(int))
for m in movements:
    assert date.fromisoformat(m['date'])<=asof
    if m['source']:
        state[m['product_passport_id']][m['source']]-=m['quantity']
        assert state[m['product_passport_id']][m['source']]>=0, m['id']
    if m['destination']:
        state[m['product_passport_id']][m['destination']]+=m['quantity']

all_locations={x['id'] for x in data['locations']}
for snap in data['inventory_snapshot']:
    pid=snap['product_passport_id']; item=items[snap['item_id']]; st=state[pid]
    assert snap['locations']=={loc:st[loc] for loc in all_locations if st[loc]}
    assert snap['external_workers']=={x[4:]:v for x,v in st.items() if x.startswith('EXT:') and v}
    assert snap['owned_qty']==sum(v for key,v in st.items() if key in all_locations or key.startswith('EXT:'))
    assert snap['cost_value_inr']==snap['owned_qty']*item['purchase_rate_inr']
    assert snap['age_days']==(asof-date.fromisoformat(snap['received_on'])).days

owner=M['expected_owner_metrics']; snap=data['inventory_snapshot']
assert owner['total_owned_inventory_value_inr']==sum(x['cost_value_inr'] for x in snap)
assert owner['inventory_ageing_90d_value_inr']==sum(x['cost_value_inr'] for x in snap if x['owned_qty']>0 and x['age_days']>=90)
assert owner['open_job_count']==sum(j['outstanding_qty']>0 for j in job_map.values())
assert owner['overdue_job_count']==sum(j['outstanding_qty']>0 and j['due_on']<asof.isoformat() for j in job_map.values())
assert owner['items_with_external_workers']==sum(x['external_worker_qty'] for x in snap)
assert owner['sales_this_month_inr']==sum(s['grand_total_inr'] for s in data['sales_invoices'] if s['invoice_date'][:7]=='2026-09')
print('PASS: synthetic tenant, unique IDs, all relational references, no duplicate purchase batches')
print('PASS: each transaction and sales return links to its source; job balances and dates reconcile')
print('PASS: chronological inventory movements never go negative; snapshots and owner metrics reconcile')
print(f"Fixture: {len(data['item_master'])} items, {len(job_map)} jobs ({owner['overdue_job_count']} overdue), {len(data['sales_invoices'])} sales")

"""One isolated first-pass run; no download or production integration."""
import argparse
from .core import OUT

def main():
    p=argparse.ArgumentParser();p.add_argument('--run-id',default='v0-first');p.add_argument('--category-groups-per-class',type=int,default=1000);p.add_argument('--qwen-budget-seconds',type=int,default=180);a=p.parse_args()
    from . import inventory,prepare,embed,train,qwen,evaluate,text_sensitivity,report,check_sources
    if not (OUT/'cache/inventory.jsonl').exists():inventory.run()
    prepare.run()
    for dataset,cap in [('ai4culture',0),('indofashion',a.category_groups_per_class)]:
        embed.run(dataset,cap);train.run(dataset,a.run_id,cap)
        qwen.run(dataset,a.run_id,a.qwen_budget_seconds)
    evaluate.run(a.run_id);text_sensitivity.run(a.run_id);report.run(a.run_id);check_sources.run()

if __name__=='__main__':main()

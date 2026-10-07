"""Verify inventory-time source metadata and decoded-file hashes without writes."""
import argparse
import hashlib
import json
from .core import ROOT,OUT,read_rows

def run(full=False,pdf_run_id=None):
    source=json.loads((OUT/'cache/source-snapshot.json').read_text());changed=[]
    for item in source:
        p=ROOT/item['path']
        if not p.exists() or p.stat().st_size!=item['size'] or p.stat().st_mtime_ns!=item['mtime_ns']:changed.append(item['path'])
    if full:
        for row in read_rows(OUT/'cache/inventory.jsonl'):
            if '::' not in row['path'] and hashlib.sha256((ROOT/row['path']).read_bytes()).hexdigest()!=row['sha256']:changed.append(row['path'])
    if changed:raise RuntimeError(f'Source changes detected: {changed[:10]}')
    if pdf_run_id:
        from .core import run_folder
        from .extract_real_pdfs import sha_file
        report=json.loads((run_folder(pdf_run_id)/'pdf-extraction.json').read_text())
        for source in report['sources']:
            if sha_file(ROOT/source['source_path'])!=source['source_file_sha256']:raise RuntimeError('PDF source SHA256 changed')
        print(f'PASS: {len(report["sources"])} PDF source SHA256 hashes unchanged')
    print(f'PASS: {len(source)} source file sizes/mtimes unchanged'+('; direct-image SHA256 verified' if full else ''))

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--full',action='store_true');p.add_argument('--pdf-run-id');a=p.parse_args();run(a.full,a.pdf_run_id)

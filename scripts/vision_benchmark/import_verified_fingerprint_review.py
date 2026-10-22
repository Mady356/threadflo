"""Import a specifically user-attested assisted review without losing uncertainty."""
import argparse
from collections import Counter
from datetime import datetime, timezone
import json
from pathlib import Path
import shutil
import zipfile

from .core import digest, read_rows, run_folder, write_json, write_rows
from .fingerprint_report import save_review


def import_review(archive, folder, attestation):
    archive = Path(archive)
    raw = archive.read_bytes()
    sha = digest(raw)
    receipt = folder / 'review-imports' / sha / 'human-verified-source-of-truth.json'
    if receipt.exists():
        return json.loads(receipt.read_text())['summary']
    with zipfile.ZipFile(archive) as z:
        info = z.getinfo('assistant_draft_annotations.json')
        if info.file_size > 5_000_000:
            raise ValueError('Review JSON exceeds size limit')
        original = z.read(info)
        data = json.loads(original)
    records = {r['id']: r for r in read_rows(folder / 'fingerprints.jsonl')}
    crops, pairs = data['motif_candidates'], data['pair_candidates']
    crop_labels = {'provisional_keep': 'NOT_ASSESSABLE', 'needs_better_crop': 'NOT_ASSESSABLE',
                   'reject_as_motif': 'REJECT', 'duplicate_proposal': 'REJECT'}
    pair_labels = {'visually_different': 'DIFFERENT_MOTIF', 'not_assessable': 'UNCERTAIN', 'uncertain': 'UNCERTAIN'}
    pending = []
    seen = set()
    for kind, rows, labels in [('crop', crops, crop_labels), ('pair', pairs, pair_labels)]:
        for row in rows:
            if row['review_id'] in seen:
                raise ValueError('Duplicate review ID')
            seen.add(row['review_id'])
            status = row['assistant_draft']['status']
            item = dict(source_id=row['source_id'], kind=kind, label=labels[status],
                        reviewer='User confirmation in conversation', reviewer_kind='human', confirmed_by_human=True)
            if kind == 'crop':
                region = next(s for s in records[row['source_id']]['regions'] if s['id'] == row['region_id'])
                motif = next(m for m in region['motifs'] if m['id'] == row['prototype_id'])
                if motif['source_bbox'] != row['source_bbox']:
                    raise ValueError('Source crop mismatch')
                item['motif_id'] = motif['id']
            else:
                item['target_id'] = row['target_id']
            pending.append((item, row, status))
    # Validate every row through the existing review validator before touching live history.
    # core writes are restricted to benchmark directories, so use a benchmark staging folder.
    staging = folder / 'review-imports' / (sha + '-validation')
    staging.mkdir(parents=True, exist_ok=False)
    try:
        shutil.copyfile(folder / 'fingerprints.jsonl', staging / 'fingerprints.jsonl')
        entries = [save_review(staging, item) for item, _, _ in pending]
    finally:
        for path in staging.iterdir():
            path.unlink()
        staging.rmdir()
    history_path = folder / 'fingerprint-review-history.jsonl'
    history = read_rows(history_path) if history_path.exists() else []
    for entry, (_, row, status) in zip(entries, pending):
        prior = next((r for r in reversed(history) if all(r.get(k) == entry.get(k) for k in
                     ('source_id', 'kind', 'motif_id', 'target_id', 'source_motif_id', 'target_motif_id'))), None)
        entry.update(run_id=folder.name, version=len(history)+1, previous_version=prior['version'] if prior else None,
                     review_source='user_attested_assisted_archive', archive_sha256=sha,
                     imported_review_id=row['review_id'], verified_assessment=status,
                     original_assessment=row['assistant_draft'], human_attestation=attestation,
                     annotation_origin='assistant_draft_then_user_verified', production_training_allowed=False)
        history.append(entry)
    summary = {'crop_judgments': dict(Counter(r['assistant_draft']['status'] for r in crops)),
               'pair_judgments': dict(Counter(r['assistant_draft']['status'] for r in pairs)),
               'imported_rows': len(pending), 'archive_sha256': sha}
    receipt.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(archive, receipt.parent / 'original-review.zip')
    write_rows(history_path, history)
    write_json(receipt, {'human_ground_truth': True, 'human_attestation': attestation,
               'verified_at': datetime.now(timezone.utc).isoformat(), 'original_archive_content': data,
               'summary': summary, 'production_training_allowed': False,
               'scope': 'Only supplied candidate judgments; not exhaustive labels or localized pair truth',
               'mapping_note': 'Exact verified_assessment retained in history. Provisional keeps and recrop requests remain NOT_ASSESSABLE for binary scoring; no occurrences inferred.'})
    return summary


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('archive')
    p.add_argument('--run-id', default='v5-design-fingerprint')
    p.add_argument('--human-attestation', required=True)
    args = p.parse_args()
    print(json.dumps(import_review(args.archive, run_folder(args.run_id), args.human_attestation), indent=2))

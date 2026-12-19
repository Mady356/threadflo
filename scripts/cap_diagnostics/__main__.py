import argparse
import json
from pathlib import Path
from .protocol import freeze

parser = argparse.ArgumentParser()
parser.add_argument("phase", choices=["freeze","run","report","review","rank","diagnose"])
parser.add_argument("--root", type=Path, required=True)
args = parser.parse_args()
pack, output = args.root/"pack", args.root/"results"
if args.phase == "freeze":
    plan=freeze(pack,output)
    print(json.dumps({"protocol_sha256":plan["protocol_sha256"],"gallery":len(plan["gallery_ids"]),
                      "near_duplicates":plan["near_duplicate_policy"]["matches"]}))
elif args.phase == "diagnose":
    from .diagnose import diagnose
    diagnose(output)
elif args.phase == "rank":
    from .experiment import finish
    finish(pack,output)
elif args.phase == "run":
    from .experiment import run
    run(pack,output)
else:
    from .report import report
    report(pack,output,review_only=args.phase=="review")

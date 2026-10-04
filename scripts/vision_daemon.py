"""Private stdin/stdout protocol; model weights persist, request outputs do not."""
import contextlib
import io
import json
import sys

kind = sys.argv[1]
with contextlib.redirect_stdout(sys.stderr):
    if kind == 'pretrained':
        import vision_pretrained as worker
    elif kind == 'semantic':
        import vision_semantic as worker
    else:
        raise ValueError('Unsupported model worker')

for line in sys.stdin:
    request = json.loads(line)
    output = io.StringIO()
    try:
        sys.argv = [kind] + request['args']
        with contextlib.redirect_stdout(output):
            worker.main()
        response = {'id': request['id'], 'output': output.getvalue()}
    except Exception:
        response = {'id': request['id'], 'error': 'inference_failed'}
    print(json.dumps(response), flush=True)
    output.close()
    sys.argv = [kind]
    del response, request

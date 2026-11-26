"""Bounded diagnostics of the unchanged semantic worker on the checked-in kurta only.

The supervisor kills only its own child at the existing 180-second boundary.
Instrumentation never exports decoded free text or alters generation settings.
"""
import argparse
import functools
import hashlib
import json
import os
from pathlib import Path
import platform
import resource
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
PHOTO = ROOT / "fixtures/visual-decomposition/kurta_front.png"
PREFIX = "THREADFLO_DIAGNOSTIC "


def execute_worker(request):
    start = time.perf_counter()
    def event(stage, **values):
        print(PREFIX + json.dumps({"stage": stage, "elapsedMs": (time.perf_counter()-start)*1000, **values}), file=sys.stderr, flush=True)
    event("import_started", python=platform.python_version())
    import torch
    import transformers
    from transformers import AutoProcessor, Qwen2VLForConditionalGeneration
    import vision_semantic as worker
    event("imports_complete", torch=torch.__version__, transformers=transformers.__version__, mpsAvailable=torch.backends.mps.is_available(), requestedDevice=os.environ.get("THREADFLO_VISION_DEVICE", "auto"), cpuThreads=torch.get_num_threads())
    selected = None
    def synchronize():
        if selected == "mps": torch.mps.synchronize()
        elif selected and selected.startswith("cuda"): torch.cuda.synchronize(selected)
    def memory():
        peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        values = {"peakRssBytes": int(peak if sys.platform == "darwin" else peak*1024)}
        if selected == "mps":
            for name in ["current_allocated_memory", "driver_allocated_memory", "recommended_max_memory"]:
                method = getattr(torch.mps, name, None)
                if method: values[name] = method()
        return values
    processor_loader = AutoProcessor.from_pretrained
    def load_processor(cls, *args, **kwargs):
        t = time.perf_counter(); event("processor_load_started")
        processor = processor_loader(*args, **kwargs)
        event("processor_load_complete", durationMs=(time.perf_counter()-t)*1000)
        decode = processor.batch_decode
        @functools.wraps(decode)
        def trace_decode(*args, **kwargs):
            texts = decode(*args, **kwargs)
            text = texts[0] if texts else ""
            try:
                parsed = json.loads(text[text.find("{"):text.rfind("}")+1])
                valid = isinstance(parsed, dict)
            except Exception: valid = False
            event("decode_complete", decodedCharacters=len(text), decodedSha256=hashlib.sha256(text.encode()).hexdigest(), jsonObjectParseable=valid)
            return texts
        processor.batch_decode = trace_decode
        return processor
    AutoProcessor.from_pretrained = classmethod(load_processor)
    model_loader = Qwen2VLForConditionalGeneration.from_pretrained
    def load_weights(cls, *args, **kwargs):
        t = time.perf_counter(); event("weight_load_started", requestedDtype=str(kwargs.get("torch_dtype")))
        model = model_loader(*args, **kwargs)
        event("weight_load_complete", durationMs=(time.perf_counter()-t)*1000, **memory())
        move = model.to
        @functools.wraps(move)
        def trace_move(*args, **kwargs):
            nonlocal selected
            selected = str(args[0]) if args else str(kwargs.get("device"))
            t = time.perf_counter(); event("device_transfer_started", device=selected)
            result = move(*args, **kwargs); synchronize()
            event("device_transfer_complete", durationMs=(time.perf_counter()-t)*1000, **memory())
            return result
        model.to = trace_move
        calls = 0
        forward = model.forward
        @functools.wraps(forward)
        def trace_forward(*args, **kwargs):
            nonlocal calls
            calls += 1; first = calls == 1
            if first: event("prefill_started", inputTokens=int(kwargs["input_ids"].shape[-1]) if kwargs.get("input_ids") is not None else None)
            t = time.perf_counter()
            output = forward(*args, **kwargs)
            if first or calls % 16 == 0:
                synchronize(); event("prefill_complete" if first else "decode_progress", forwardCalls=calls, durationMs=(time.perf_counter()-t)*1000, **memory())
            return output
        model.forward = trace_forward
        generate = model.generate
        @functools.wraps(generate)
        def trace_generate(*args, **kwargs):
            synchronize(); t = time.perf_counter()
            event("generation_started", device=selected, dtype=str(next(model.parameters()).dtype), inputTokens=int(kwargs["input_ids"].shape[-1]), maxNewTokens=kwargs.get("max_new_tokens"), doSample=kwargs.get("do_sample"), imageGrid=kwargs.get("image_grid_thw").tolist() if kwargs.get("image_grid_thw") is not None else None, **memory())
            output = generate(*args, **kwargs); synchronize()
            event("generation_complete", durationMs=(time.perf_counter()-t)*1000, outputTokens=int(output.shape[-1]-kwargs["input_ids"].shape[-1]), forwardCalls=calls, **memory())
            return output
        model.generate = trace_generate
        return model
    Qwen2VLForConditionalGeneration.from_pretrained = classmethod(load_weights)
    sys.argv = ["vision_semantic.py", str(PHOTO), str(request)]
    worker.main()
    event("worker_returned", **memory())


def supervise(args):
    from model_manifest import SEMANTIC_REVISION, semantic_verified
    if args.device not in ("mps", "cpu"): raise ValueError("Explicit diagnostic device required")
    request = Path(args.request).resolve()
    request_doc = json.loads(request.read_text())
    if request_doc.get("mode") != "VISUAL_ONLY": raise ValueError("Visual-only fixture request required")
    checksum_start = time.perf_counter()
    verified = semantic_verified(ROOT / "models/semantic/qwen2-vl-2b")
    if not verified: raise ValueError("Installed semantic model manifest mismatch")
    checksum_ms = (time.perf_counter()-checksum_start)*1000
    directory = Path(tempfile.mkdtemp(prefix="threadflo-semantic-diagnosis-"))
    stdout_path, stderr_path = directory/"stdout.log", directory/"stderr.log"
    env = {**os.environ, "PYTHONDONTWRITEBYTECODE": "1", "THREADFLO_VISION_DEVICE": args.device}
    with stdout_path.open("w") as stdout, stderr_path.open("w") as stderr:
        started = time.perf_counter()
        child = subprocess.Popen([sys.executable, str(Path(__file__).resolve()), "--worker", "--request", str(request)], cwd=ROOT, env=env, stdout=stdout, stderr=stderr)
        samples, timed_out = [], False
        while child.poll() is None:
            elapsed = time.perf_counter()-started
            if elapsed >= 180:
                timed_out = True; child.kill(); child.wait(); break
            try:
                sample = subprocess.run(["ps", "-p", str(child.pid), "-o", "pid=,pcpu=,rss=,etime="], capture_output=True, text=True, check=True).stdout.strip()
                samples.append({"elapsedMs": elapsed*1000, "psPidCpuPercentRssKiBElapsed": sample, "loadAverage": os.getloadavg()})
            except Exception: pass
            if len(samples) % 3 == 1: print(json.dumps({"childPid":child.pid,"elapsedSeconds":round(elapsed,1),"latestTrace":stderr_path.read_text().splitlines()[-1:] }), flush=True)
            time.sleep(min(5, max(.01,180-elapsed)))
        elapsed_ms = (time.perf_counter()-started)*1000
    events = [json.loads(line[len(PREFIX):]) for line in stderr_path.read_text().splitlines() if line.startswith(PREFIX)]
    outputs = []
    for line in stdout_path.read_text().splitlines():
        try: outputs.append(json.loads(line))
        except Exception: pass
    report = {"commit":subprocess.check_output(["git","rev-parse","HEAD"],cwd=ROOT,text=True).strip(),"measuredAt":time.strftime("%Y-%m-%dT%H:%M:%SZ",time.gmtime()),"evidenceClass":"engineering-fixture","photograph":"fixtures/visual-decomposition/kurta_front.png","photographSha256":hashlib.sha256(PHOTO.read_bytes()).hexdigest(),"modelId":"Qwen/Qwen2-VL-2B-Instruct","modelRevision":SEMANTIC_REVISION,"installedManifestVerified":verified,"manifestVerificationMs":checksum_ms,"device":args.device,"timeoutMs":180000,"timeoutChanged":False,"timedOut":timed_out,"exitCode":child.returncode,"elapsedMs":elapsed_ms,"events":events,"outputs":outputs,"resourceSamples":samples,"localRawLogDirectory":str(directory),"note":"Instrumented execution of the unchanged worker main/load/generate settings. Only the owned diagnostic child can be killed at the existing 180-second boundary. Generated free text is not exported. No merchant data, model training or real-saree claim."}
    output = ROOT / f"docs/integration/garment-semantic-{args.device}-diagnosis.json"
    output.write_text(json.dumps(report,indent=2)+"\n")
    print(json.dumps({"output":str(output),"timedOut":timed_out,"exitCode":child.returncode,"elapsedMs":elapsed_ms,"lastEvent":events[-1] if events else None,"workerStatus":outputs[-1].get("status") if outputs else None}),flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--request", required=True)
    parser.add_argument("--device", default="mps")
    parser.add_argument("--worker", action="store_true")
    parsed = parser.parse_args()
    execute_worker(Path(parsed.request)) if parsed.worker else supervise(parsed)

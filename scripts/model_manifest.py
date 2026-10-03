"""Pins for the existing installed models; no downloads and no image data."""
import hashlib

DINO_SOURCE_SHA256 = '041ad5d1e3d0d97986db3d8c8db60a8723006ea1250f7c112ddbdc178c634bf6'
SEMANTIC_REVISION = '895c3a49bc3fa70a340399125c650a463535e71c'
SEMANTIC_FILES = {
    'model-00001-of-00002.safetensors': '994ac2b03f97de8bc647d0fe5eba2e4b632b3e28dc03574c29bdfc36cf47e1b9',
    'model-00002-of-00002.safetensors': '92540d8353c8d226a589a3b179bdb33851c970ee2cc2ac7ba035f79425e7b833',
    'config.json': '422adefa19e62dd175961cec85bc0400344fe5bf9b22bd1182e05aaae78556e0',
    'preprocessor_config.json': 'b5eaad0c2815f07631535dcc58f3c462b0d73693638ad21d19f3c50820eae1cc',
    'tokenizer_config.json': 'ff5c4fd898fe8c39591eb70e5d39d2782802d4204d6ae9ba1223252f354842a0',
    'tokenizer.json': 'cb63a0a23eef3d5b01063a9880a1925a65aaf4d1591d519910ee3527852950a0',
    'model.safetensors.index.json': '260ab9fa1418d6d6ab79daa1d9da2c47264f3b72edb4630fc799077ac67d27c6',
}

def file_digest(path):
    digest = hashlib.sha256()
    with path.open('rb') as source:
        for chunk in iter(lambda: source.read(1024*1024), b''): digest.update(chunk)
    return digest.hexdigest()

def source_digest(path):
    digest = hashlib.sha256()
    for file in sorted(path.rglob('*.py')):
        digest.update(str(file.relative_to(path)).encode()); digest.update(file.read_bytes())
    return digest.hexdigest()

def semantic_verified(path):
    return all((path/name).is_file() and file_digest(path/name) == digest for name, digest in SEMANTIC_FILES.items())

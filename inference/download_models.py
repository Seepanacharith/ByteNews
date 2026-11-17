"""Download pinned ONNX weights into MODEL_DIR and verify SHA-256 before use."""
import hashlib
import os
import tempfile
from pathlib import Path
from urllib.request import urlopen

ROOT = Path(os.environ.get('MODEL_DIR', Path(__file__).resolve().parent))
FILES = [
    ('Xenova/all-MiniLM-L6-v2', '751bff37182d3f1213fa05d7196b954e230abad9', [
        ('onnx/model_quantized.onnx', 'minilm/model.onnx', 'afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1'),
        ('tokenizer.json', 'minilm/tokenizer.json', 'da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0'),
    ]),
    ('Xenova/distilbart-cnn-6-6', '6b476295a3cf27d5b20e8c8b847a54ab8e5d0df9', [
        ('onnx/encoder_model_quantized.onnx', 'distilbart/encoder_model_quantized.onnx', '14d9b2d8fb1b6ebf7133046eaba3ea0dc0539be0523caa14c3e9b22131518a02'),
        ('onnx/decoder_model_quantized.onnx', 'distilbart/decoder_model_quantized.onnx', '034156c203b082ef11ac78e46cfffc96dd2f83f2c6c5a1d16401eef97291ae5e'),
        ('tokenizer.json', 'distilbart/tokenizer.json', '2f1a555a1ee93656b4e6f67aa75d492a843c225e5ef754bae24c36bd85851cd7'),
    ]),
]


def checksum(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def install():
    for name, revision, assets in FILES:
        for filename, target, digest in assets:
            path = ROOT / target
            path.parent.mkdir(parents=True, exist_ok=True)
            if path.is_file() and checksum(path) == digest:
                continue
            url = f'https://huggingface.co/{name}/resolve/{revision}/{filename}'
            with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as output:
                pending = Path(output.name)
            try:
                with urlopen(url, timeout=120) as response, pending.open('wb') as output:
                    while chunk := response.read(1024 * 1024):
                        output.write(chunk)
                if checksum(pending) != digest:
                    raise RuntimeError(f'SHA-256 mismatch for {filename}')
                os.replace(pending, path)
            finally:
                pending.unlink(missing_ok=True)


if __name__ == '__main__':
    install()

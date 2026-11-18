"""Small, offline CPU inference service for news matching and summarization."""
import os
import re
from pathlib import Path
from threading import BoundedSemaphore
from contextlib import contextmanager
from typing import Annotated

import numpy as np
import onnxruntime as ort
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field, StringConstraints
from tokenizers import Tokenizer

ROOT = Path(os.environ.get('MODEL_DIR', Path(__file__).resolve().parent))
CPU = ['CPUExecutionProvider']
ort.disable_telemetry_events()


def session(relative):
    options = ort.SessionOptions()
    options.enable_cpu_mem_arena = False
    options.enable_mem_pattern = False
    options.add_session_config_entry('session.disable_prepacking', '1')
    options.inter_op_num_threads = 1
    options.intra_op_num_threads = int(os.environ.get('INFERENCE_THREADS', '1'))
    options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
    return ort.InferenceSession(str(ROOT / relative), options, providers=CPU)


embedder = session('minilm/model.onnx')
embedding_tokenizer = Tokenizer.from_file(str(ROOT / 'minilm/tokenizer.json'))
embedding_tokenizer.enable_padding()
embedding_tokenizer.enable_truncation(256)
encoder = session('distilbart/encoder_model_quantized.onnx')
decoder = session('distilbart/decoder_model_quantized.onnx')
summary_tokenizer = Tokenizer.from_file(str(ROOT / 'distilbart/tokenizer.json'))
summary_tokenizer.enable_truncation(288)
embedding_slots = BoundedSemaphore(2)
summary_slots = BoundedSemaphore(1)
app = FastAPI(title='NewsSphere inference', docs_url=None, redoc_url=None)

Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=10000)]


class EmbedRequest(BaseModel):
    texts: list[Text] = Field(min_length=1, max_length=32)


class SummaryRequest(BaseModel):
    text: Text


@contextmanager
def reserve(slots):
    if not slots.acquire(blocking=False):
        raise HTTPException(429, 'Inference capacity is busy.', headers={'Retry-After': '2'})
    try:
        yield
    finally:
        slots.release()


@app.get('/health')
def health():
    return {'status': 'ok', 'embedding': 'all-MiniLM-L6-v2', 'summarization': 'distilbart-cnn-6-6'}


def embeddings(texts):
    if len(texts) > 4:
        return np.concatenate([embeddings(texts[i:i+4]) for i in range(0, len(texts), 4)])
    batch = embedding_tokenizer.encode_batch(texts)
    ids = np.array([item.ids for item in batch], dtype=np.int64)
    mask = np.array([item.attention_mask for item in batch], dtype=np.int64)
    (hidden,) = embedder.run(['last_hidden_state'], {
        'input_ids': ids, 'attention_mask': mask, 'token_type_ids': np.zeros_like(ids),
    })
    pooled = (hidden * mask[:, :, None]).sum(axis=1) / mask.sum(axis=1)[:, None]
    pooled /= np.maximum(np.linalg.norm(pooled, axis=1, keepdims=True), 1e-12)
    return pooled.astype(np.float32)


@app.post('/embed')
def embed(body: EmbedRequest):
    with reserve(embedding_slots):
        return {'vectors': embeddings(body.texts).tolist()}


def source_sentences(text):
    # Preserve common abbreviation boundaries in English-language wire copy.
    fragments = re.split(r'(?<=[.!?])\s+(?=[A-Z0-9“"‘])', ' '.join(text.split()))
    sentences = []
    for fragment in fragments:
        if sentences and re.search(r'(?:\b(?:Dr|Mr|Ms|St|Prof|U\.S|U\.K)|\b[A-Z])\.$', sentences[-1]):
            sentences[-1] += ' ' + fragment
        else:
            sentences.append(fragment)
    return sentences[:16]


def grounded_summary(sentences, draft):
    # The generator supplies topic salience. Choose verbatim source sentences
    # to preserve numbers, names and attributions from the publisher's text.
    vectors = embeddings([draft, *sentences])
    scores = vectors[1:] @ vectors[0]
    scores[0] += 0.07
    first = int(np.argmax(scores))
    selected = [first]
    if len(sentences[first].split()) < 43 and len(sentences) >= 3:
        diversity = scores - 0.32 * (vectors[1:] @ vectors[first + 1])
        diversity[first] = -np.inf
        second = int(np.argmax(diversity))
        if len((sentences[first] + ' ' + sentences[second]).split()) <= 80:
            selected.append(second)
    return ' '.join(sentences[idx] for idx in sorted(selected))


def block_repeated_trigrams(ids, logits):
    """Block any token that would repeat a previously generated trigram."""
    if len(ids) < 3:
        return
    prefix = ids[-2:]
    for pos in range(len(ids) - 2):
        if ids[pos:pos + 2] == prefix:
            logits[ids[pos + 2]] = -np.inf


@app.post('/summarize')
def summarize(body: SummaryRequest):
    with reserve(summary_slots):
        sentences = source_sentences(body.text)
        if len(sentences) == 1 or len(body.text.split()) < 40:
            return {'summary': ' '.join(sentences), 'model': None, 'method': 'source-excerpt'}
        encoded = summary_tokenizer.encode(body.text)
        source = np.array([encoded.ids], dtype=np.int64)
        mask = np.ones_like(source)
        (hidden,) = encoder.run(['last_hidden_state'], {'input_ids': source, 'attention_mask': mask})
        # DistilBART starts with EOS followed by forced BOS. Use a bounded greedy
        # decode and stop at EOS to keep background jobs within a CPU budget.
        output_ids = [2, 0]
        budget = min(32, max(16, len(encoded.ids) // 3))
        for _ in range(budget):
            (logits,) = decoder.run(['logits'], {
                'input_ids': np.array([output_ids], dtype=np.int64),
                'encoder_attention_mask': mask,
                'encoder_hidden_states': hidden,
            })
            scores = logits[0, -1].copy()
            scores[[0, 1]] = -np.inf
            if len(output_ids) <= 8:
                scores[2] = -np.inf
            block_repeated_trigrams(output_ids, scores)
            token = int(np.argmax(scores))
            if token == 2:
                break
            output_ids.append(token)
        draft = summary_tokenizer.decode(output_ids, skip_special_tokens=True).strip()
        return {'summary': grounded_summary(sentences, draft), 'model': 'distilbart-cnn-6-6',
                'method': 'source-grounded-selection'}


if __name__ == '__main__':
    import uvicorn
    import socket
    host = os.getenv('INFERENCE_HOST', '127.0.0.1')
    port = int(os.getenv('INFERENCE_PORT', '7101'))
    config = uvicorn.Config(app, host=host, port=port, access_log=False)
    if host == '::' and socket.has_dualstack_ipv6():
        with socket.create_server(('::', port), family=socket.AF_INET6, dualstack_ipv6=True) as listener:
            uvicorn.Server(config).run(sockets=[listener])
    else:
        uvicorn.Server(config).run()

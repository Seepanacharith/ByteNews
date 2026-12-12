# Models and runtime

Both model repositories declare the Apache License, Version 2.0. The downloader pins each conversion to an immutable revision, checks SHA-256, and stores weights in `MODEL_DIR`. Downloaded weights and dependency environments belong outside Git. Keep the accompanying Apache License with redistributed weights.

| Operation | Upstream | ONNX conversion and revision |
| --- | --- | --- |
| Semantic embeddings | [sentence-transformers/all-MiniLM-L6-v2](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2) | [Xenova/all-MiniLM-L6-v2](https://huggingface.co/Xenova/all-MiniLM-L6-v2/tree/751bff37182d3f1213fa05d7196b954e230abad9) |
| English news summarization | [sshleifer/distilbart-cnn-6-6](https://huggingface.co/sshleifer/distilbart-cnn-6-6) | [Xenova/distilbart-cnn-6-6](https://huggingface.co/Xenova/distilbart-cnn-6-6/tree/6b476295a3cf27d5b20e8c8b847a54ab8e5d0df9) |

Use Python 3.12 on Linux x86-64. Install `requirements.txt`, run `python download_models.py`, then run `python inference.py`. `INFERENCE_HOST` defaults to `127.0.0.1`, `INFERENCE_PORT` to `7101`, and `INFERENCE_THREADS` to `1`. For containers, bind the inference server to `0.0.0.0` and expose it only on the internal application network. All five model and tokenizer files total approximately 295 MiB. The service performs inference locally without upstream API keys or a network connection after installation.

The embedding endpoint accepts up to 32 texts of up to 10,000 characters each and truncates to 256 model tokens. It returns L2-normalized, 384-dimensional vectors suitable for cosine similarity. The summarization endpoint accepts one text of up to 10,000 characters, truncates to 288 model tokens and generates at most 32 tokens. The small greedy decoder favors predictable CPU usage. The service uses the generated draft to rank complete publisher sentences with MiniLM and returns one or two verbatim sentences in source order. Single-sentence or very short inputs use the original excerpt directly. Source selection can omit important context and should be paired with the publisher's link. Concurrency is bounded separately for the two workloads. Clients making retryable background requests should honor `Retry-After` on HTTP 429.

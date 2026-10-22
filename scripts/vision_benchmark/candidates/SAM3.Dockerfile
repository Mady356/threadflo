# Preparation only: never built or run as part of the Mac benchmark.
FROM python:3.12-slim
ARG SAM3_COMMIT
RUN test -n "$SAM3_COMMIT"
RUN apt-get update && apt-get install -y --no-install-recommends git build-essential libglib2.0-0 libgl1 && rm -rf /var/lib/apt/lists/*
RUN pip install torch==2.10.0 torchvision==0.25.0 --index-url https://download.pytorch.org/whl/cu128
RUN git clone https://github.com/facebookresearch/sam3.git /opt/sam3 && cd /opt/sam3 && git checkout "$SAM3_COMMIT" && pip install .
RUN pip install scipy scikit-learn pillow
ENV HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 PYTHONDONTWRITEBYTECODE=1 PYTHONPATH=/workspace/scripts
WORKDIR /workspace
ENTRYPOINT ["python", "-m", "scripts.vision_benchmark.candidates.future"]

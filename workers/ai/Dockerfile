FROM python:3.11-slim
WORKDIR /opt/threadflo
COPY scripts/vision_semantic.py scripts/vision_pretrained.py scripts/download_semantic_model.py ./scripts/
COPY workers/ai/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
ENV THREADFLO_VISION_PYTHON=python
# Weights are mounted at /opt/threadflo/models. They are not baked into the image.
CMD ["python", "scripts/vision_semantic.py"]

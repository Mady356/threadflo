import torch

device = (
    "mps"
    if torch.backends.mps.is_available()
    else "cpu"
)

print("Loading DINOv2...")
print("Device:", device)

model = torch.hub.load(
    "facebookresearch/dinov2",
    "dinov2_vits14",
)

model = model.to(device)
model.eval()

x = torch.randn(1, 3, 224, 224).to(device)

with torch.inference_mode():
    y = model(x)

print("Output shape:", y.shape)
print("Success.")

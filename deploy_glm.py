"""Deploy GLM-5.2-FP8 to Vertex AI as a self-hosted dedicated endpoint.

Set PROJECT_ID / REGION via environment variables, or edit the defaults below.
Requires: pip install google-cloud-aiplatform
"""

import os

import vertexai
from vertexai import model_garden

PROJECT_ID = os.environ.get("GOOGLE_CLOUD_PROJECT", "my-gcp-project")
REGION = os.environ.get("VERTEX_LOCATION", "asia-southeast1")

vertexai.init(project=PROJECT_ID, location=REGION)

model = model_garden.OpenModel("zai-org/glm-5-2@glm-5.2-fp8")
endpoint = model.deploy(
    accept_eula=True,
    machine_type="a4-highgpu-8g",
    accelerator_type="NVIDIA_B200",
    accelerator_count=8,
    serving_container_image_uri=(
        "us-docker.pkg.dev/vertex-ai/vertex-vision-model-garden-dockers/"
        "pytorch-sglang-serve:airlock-v0.5.13.post1"
    ),
    endpoint_display_name="glm-5-2-fp8-opencode",
    model_display_name="glm-5-2-fp8-opencode",
    use_dedicated_endpoint=True,
    reservation_affinity_type="NO_RESERVATION",
)

print("Endpoint deployed:", endpoint.resource_name)


import os

from dotenv import load_dotenv
from groq import AsyncGroq

load_dotenv()

GROQ_MODEL = os.getenv(
    "GROQ_MODEL",
    "qwen/qwen3.8-27b"
)

client = AsyncGroq(
    api_key=os.environ["GROQ_API_KEY"]
)


async def generate_response(
    messages,
    tools=None,
    json_mode=False
):
    options = {
        "model": GROQ_MODEL,
        "messages": messages,
        "temperature": 0,
        "max_completion_tokens": 2048,
    }

    if tools:
        options["tools"] = tools
        options["tool_choice"] = "auto"
        options["parallel_tool_calls"] = False

    if json_mode:
        options["response_format"] = {
            "type": "json_object"
        }

    completion = await client.chat.completions.create(
        **options
    )

    return completion.choices[0].message

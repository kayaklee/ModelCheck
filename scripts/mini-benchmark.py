"""One answer per mini-SWE-agent run. The model never gets an execution tool."""

import json
import os
import sys

import requests
from minisweagent.agents.default import DefaultAgent


class Stateless:
    def get_template_vars(self):
        return {}

    def serialize(self):
        return {}


class NoTools(Stateless):
    def execute(self, *args, **kwargs):
        raise RuntimeError("Tool execution disabled")


class ChatModel(Stateless):
    """An OpenAI-compatible model adapter. Only the configured gateway is contacted."""

    def __init__(self, request):
        self.request = request
        self.metadata = {}

    def format_message(self, **fields):
        return fields

    def query(self, messages, **kwargs):
        headers = json.loads(os.environ["MODEL_CHECK_HEADERS"])
        headers["Authorization"] = "Bearer " + os.environ["MODEL_CHECK_PROVIDER_KEY"]
        r = requests.post(
            os.environ["MODEL_CHECK_CHAT_URL"],
            headers=headers,
            json={
                "model": self.request["model"],
                "messages": messages,
                "reasoning_effort": self.request["effort"],
                "max_tokens": self.request["maxTokens"],
                "stream": False,
            },
            timeout=self.request["timeoutMs"] / 1000,
            allow_redirects=False,
        )
        if r.status_code != 200:
            raise requests.HTTPError(f"HTTP {r.status_code}", response=r)
        data = r.json()
        choice = data["choices"][0]
        answer = choice["message"]
        self.metadata = {
            "model": data.get("model"),
            "usage": data.get("usage"),
            "finishReason": "refusal" if answer.get("refusal") else choice.get("finish_reason"),
        }
        if answer.get("tool_calls") or answer.get("function_call"):
            raise ValueError("Unexpected tool call")
        return self.format_message(role="assistant", content=answer.get("content") or "")

    def format_observation_messages(self, message, outputs, template_vars=None):
        return [{"role": "exit", "content": "", "extra": {"submission": message["content"]}}]


def run():
    request = json.load(sys.stdin)
    model = ChatModel(request)
    agent = DefaultAgent(
        model, NoTools(), step_limit=1, context={"context_class": "full"},
        system_template="Answer the question directly without tools. Follow the requested output format.",
        instance_template="{{ task }}",
    )
    result = agent.run(task=request["prompt"])
    return {**model.metadata, "text": result["submission"]}


if __name__ == "__main__":
    try:
        print(json.dumps(run()))
    except requests.HTTPError as exc:
        print(json.dumps({"error": str(exc), "status": exc.response.status_code}))
    except requests.Timeout:
        print(json.dumps({"error": "Response timeout", "status": 408}))
    except Exception as exc:
        # Avoid echoing HTTP payloads, headers, prompts or secrets in tracebacks.
        print(json.dumps({"error": "mini-swe-agent: " + type(exc).__name__}))

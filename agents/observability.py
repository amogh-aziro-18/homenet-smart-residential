"""
Optional Langfuse tracing for LLM agent runs.

Traces are structured for readability:
  pharmanet-supervisor (1 trace per sampled /water/run poll)
    ├── forecast-agent
    │     └── forecast-llm-decision (ChatOpenAI generation)
    └── maintenance-agent
          └── maintenance-llm-decision (ChatOpenAI generation)

LangGraph internals (RunnableLambda, ChannelWrite, etc.) are NOT traced.
"""
from __future__ import annotations

import os
from contextlib import contextmanager
from contextvars import ContextVar
from typing import Any, Dict, Iterator, Optional

from dotenv import load_dotenv

load_dotenv()

_trace_handler: ContextVar[Any] = ContextVar("langfuse_trace_handler", default=None)
_trace_active: ContextVar[bool] = ContextVar("langfuse_trace_active", default=False)
_poll_counter = 0


def langfuse_enabled() -> bool:
    """
    Tracing is on when LANGFUSE_ENABLED=true, or when API keys are set
    (unless explicitly disabled with LANGFUSE_ENABLED=false).
    """
    explicit = os.getenv("LANGFUSE_ENABLED", "").strip().lower()
    if explicit in ("0", "false", "no", "off"):
        return False
    if explicit in ("1", "true", "yes", "on"):
        return True
    return _has_credentials()


def _has_credentials() -> bool:
    return bool(
        os.getenv("LANGFUSE_PUBLIC_KEY", "").strip()
        and os.getenv("LANGFUSE_SECRET_KEY", "").strip()
    )


def _should_sample_trace() -> bool:
    """Sample polls so Langfuse is not flooded every ~10s from the mobile app."""
    global _poll_counter
    every_n = max(1, int(os.getenv("LANGFUSE_TRACE_EVERY_N", "6")))
    _poll_counter += 1
    return _poll_counter % every_n == 0


def _tracing_active() -> bool:
    return _trace_active.get()


def get_invoke_config(*, run_name: str | None = None) -> Dict[str, Any]:
    """LangChain LLM invoke config — only for direct llm.invoke(), not LangGraph."""
    handler = _trace_handler.get()
    if handler is None:
        return {}
    cfg: Dict[str, Any] = {"callbacks": [handler]}
    if run_name:
        cfg["run_name"] = run_name
    return cfg


def _flush_langfuse() -> None:
    try:
        from langfuse import get_client

        get_client().flush()
    except Exception:
        pass


@contextmanager
def agent_span(
    name: str,
    *,
    input_data: Optional[Dict[str, Any]] = None,
) -> Iterator[None]:
    """Named span for a high-level agent step (forecast, maintenance, etc.)."""
    if not _tracing_active():
        yield
        return

    try:
        from langfuse import get_client

        clean_input = {k: v for k, v in (input_data or {}).items() if v is not None}
        with get_client().start_as_current_observation(
            as_type="span",
            name=name,
            input=clean_input or None,
        ):
            yield
    except Exception as exc:
        print(f"[langfuse] agent_span({name}) failed: {exc}")
        yield


@contextmanager
def trace_water_run(
    *,
    session_id: str,
    metadata: Optional[Dict[str, Any]] = None,
    tags: Optional[list[str]] = None,
) -> Iterator[None]:
    """
    Parent trace for a /water/run cycle. Child LLM calls use get_invoke_config().
    """
    if not langfuse_enabled() or not _has_credentials():
        yield
        return

    if not _should_sample_trace():
        yield
        return

    try:
        from langfuse import get_client, propagate_attributes
        from langfuse.langchain import CallbackHandler
    except ImportError:
        yield
        return

    meta_str = (
        {k: str(v) for k, v in metadata.items()}
        if metadata
        else None
    )
    handler_token = None
    active_token = None

    try:
        client = get_client()
        clean_meta = {k: v for k, v in (metadata or {}).items() if v is not None}

        with client.start_as_current_observation(
            as_type="span",
            name="pharmanet-supervisor",
            input=clean_meta or None,
        ):
            with propagate_attributes(
                session_id=session_id,
                metadata=meta_str,
                tags=tags or ["pharmanet", "supervisor"],
                trace_name="pharmanet-supervisor",
            ):
                # update_trace=False — avoid dumping raw LangChain state on the root trace
                handler = CallbackHandler(update_trace=False)
                handler_token = _trace_handler.set(handler)
                active_token = _trace_active.set(True)
                yield
    except Exception as exc:
        print(f"[langfuse] trace_water_run failed (orchestration continues): {exc}")
        yield
    finally:
        if handler_token is not None:
            _trace_handler.reset(handler_token)
        if active_token is not None:
            _trace_active.reset(active_token)
        _flush_langfuse()

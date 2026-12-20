from __future__ import annotations


class JobProcessingError(RuntimeError):
    """A processor failure with a stable machine-readable code."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message

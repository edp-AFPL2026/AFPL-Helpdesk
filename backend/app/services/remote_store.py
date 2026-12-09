"""
Remote-tool credentials (ID and password) are stored directly in the users table.
These stubs exist so callers don't need to change.
"""


class NotStored(RuntimeError):
    pass


def save(user) -> None:
    pass


def restore_all(engine) -> tuple[int, int]:
    return 0, 0

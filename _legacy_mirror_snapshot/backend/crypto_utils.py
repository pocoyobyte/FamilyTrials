"""Fernet-based symmetric encryption for the Discord token at rest.

Bootstraps `TOKEN_ENCRYPTION_KEY` into /app/backend/.env on first use if missing.
"""
import os
from pathlib import Path
from cryptography.fernet import Fernet


ENV_PATH = Path(__file__).parent / ".env"
KEY_NAME = "TOKEN_ENCRYPTION_KEY"


def _persist_env_var(name: str, value: str) -> None:
    """Append a key=value to .env if the key is not already present."""
    if ENV_PATH.exists():
        content = ENV_PATH.read_text()
        if any(line.startswith(f"{name}=") for line in content.splitlines()):
            return
        if not content.endswith("\n"):
            content += "\n"
        content += f'{name}="{value}"\n'
        ENV_PATH.write_text(content)
    else:
        ENV_PATH.write_text(f'{name}="{value}"\n')


def get_or_create_fernet_key() -> bytes:
    """Return the Fernet key bytes, generating + persisting one if needed."""
    key = os.environ.get(KEY_NAME)
    if not key:
        key = Fernet.generate_key().decode()
        os.environ[KEY_NAME] = key
        _persist_env_var(KEY_NAME, key)
    return key.encode()


def encrypt_token(token: str) -> str:
    f = Fernet(get_or_create_fernet_key())
    return f.encrypt(token.encode()).decode()


def decrypt_token(encrypted: str) -> str:
    f = Fernet(get_or_create_fernet_key())
    return f.decrypt(encrypted.encode()).decode()

#!/usr/bin/env python3
"""Sign a release manifest's raw UTF-8 bytes with Ed25519 (detached base64 .sig)."""

from __future__ import annotations

import argparse
import base64
import binascii
import os
import sys
from pathlib import Path

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey


def load_private_key(env_name: str) -> Ed25519PrivateKey:
    raw_b64 = "".join(os.environ.get(env_name, "").split())
    if not raw_b64:
        raise SystemExit(
            f"Missing signing key secret in environment variable: {env_name}"
        )
    try:
        raw = base64.b64decode(raw_b64, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise SystemExit(f"Invalid base64 encoding in {env_name}") from exc
    if len(raw) != 32:
        raise SystemExit(f"{env_name} must decode to a 32-byte raw Ed25519 private key")
    return Ed25519PrivateKey.from_private_bytes(raw)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path, help="Path to the manifest file to sign")
    parser.add_argument("output", type=Path, help="Path to write detached base64 .sig")
    parser.add_argument(
        "--key-env",
        default="UPLOADER_UPDATE_SIGNING_KEY",
        help="Environment variable holding raw 32-byte base64 Ed25519 private key",
    )
    args = parser.parse_args()

    private_key = load_private_key(args.key_env)
    manifest_bytes = args.manifest.read_bytes()
    signature = private_key.sign(manifest_bytes)
    private_key.public_key().verify(signature, manifest_bytes)
    args.output.write_text(
        base64.b64encode(signature).decode("ascii") + "\n", encoding="ascii"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())

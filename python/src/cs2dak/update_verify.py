"""Shared update manifest fetching, Ed25519 signature verification, and parsing.

Reused by desktop products in this repository (RivalHub Demo Uploader now,
DAK Studio later). Contains no UI, relay scripts, or product-specific paths.
"""

from __future__ import annotations

import base64
import binascii
import json
import re
import socket
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from typing import Callable, Sequence

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

MAX_MANIFEST_BYTES = 256 * 1024
MAX_SIG_BYTES = 4096
MAX_INSTALLER_BYTES = 512 * 1024 * 1024
ED25519_PUBLIC_KEY_BYTES = 32
ED25519_SIGNATURE_BYTES = 64

STABLE_SEMVER_RE = re.compile(r"^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$")
SAFE_EXE_NAME_RE = re.compile(r"^[A-Za-z0-9._-]+\.exe$")
SHA256_RE = re.compile(r"^[0-9a-fA-F]{64}$")

UPLOADER_MANIFEST_SCHEMA = "cs2-demo-analysis-kit/uploader-distribution-1"
ALLOWED_UPDATE_HOSTS = frozenset(
    {
        "dakupdate.starfie1d.top",
        "localhost",
        "github.com",
        "objects.githubusercontent.com",
        "release-assets.githubusercontent.com",
        "ghfast.top",
        "gh-proxy.com",
        "ghproxy.net",
    }
)


class UpdateVerificationError(Exception):
    """Structured failure raised during update manifest fetch or verification."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass(frozen=True)
class UploaderInstallerAsset:
    """Verified installer target parsed from a signed Uploader manifest."""

    version: str
    name: str
    size: int
    sha256: str
    urls: tuple[str, ...]
    manifest_url: str


def parse_stable_semver(raw: str) -> tuple[int, int, int] | None:
    """Parse strict stable MAJOR.MINOR.PATCH (rejects prerelease, v-prefix, leading zeros)."""
    if not isinstance(raw, str):
        return None
    match = STABLE_SEMVER_RE.fullmatch(raw.strip())
    if not match:
        return None
    return (int(match.group(1)), int(match.group(2)), int(match.group(3)))


def is_stable_version(raw: str) -> bool:
    return parse_stable_semver(raw) is not None


def compare_semver(a: tuple[int, int, int], b: tuple[int, int, int]) -> int:
    if a == b:
        return 0
    return -1 if a < b else 1


def decode_ed25519_public_key(public_key_b64: str) -> Ed25519PublicKey:
    """Decode a built-in raw 32-byte Ed25519 public key from base64."""
    cleaned = "".join((public_key_b64 or "").split())
    if not cleaned:
        raise UpdateVerificationError("unconfigured", "未配置更新验签公钥，已拒绝未认证更新")
    try:
        raw = base64.b64decode(cleaned, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise UpdateVerificationError("authenticity", "内置更新验签公钥格式无效") from exc
    if len(raw) != ED25519_PUBLIC_KEY_BYTES:
        raise UpdateVerificationError("authenticity", "内置更新验签公钥长度无效")
    return Ed25519PublicKey.from_public_bytes(raw)


def verify_detached_signature(
    manifest_bytes: bytes, signature_b64_bytes: bytes, public_key_b64: str
) -> None:
    """Verify a base64-encoded detached Ed25519 signature over raw UTF-8 manifest bytes."""
    public_key = decode_ed25519_public_key(public_key_b64)
    try:
        sig_text = signature_b64_bytes.decode("ascii").strip()
        sig_raw = base64.b64decode("".join(sig_text.split()), validate=True)
    except (UnicodeDecodeError, binascii.Error, ValueError) as exc:
        raise UpdateVerificationError("authenticity", "更新签名格式无效") from exc
    if len(sig_raw) != ED25519_SIGNATURE_BYTES:
        raise UpdateVerificationError("authenticity", "更新签名长度无效")
    try:
        public_key.verify(sig_raw, manifest_bytes)
    except InvalidSignature as exc:
        raise UpdateVerificationError("authenticity", "更新清单签名校验失败") from exc


def validate_https_url(url: str, *, allowed_hosts: frozenset[str] = ALLOWED_UPDATE_HOSTS) -> str:
    """Validate an HTTPS update URL with no credentials and an allowlisted hostname."""
    if not isinstance(url, str):
        raise UpdateVerificationError("invalid_manifest", "更新地址必须是字符串")
    parsed = urllib.parse.urlsplit(url)
    host = (parsed.hostname or "").lower()
    if parsed.scheme != "https" or parsed.username or parsed.password or not host:
        raise UpdateVerificationError("invalid_manifest", f"更新地址不安全：{url}")
    if host not in allowed_hosts:
        raise UpdateVerificationError("invalid_manifest", f"更新地址域名不在白名单：{host}")
    return url


def _is_versioned_release_url(url: str, version: str, name: str) -> bool:
    path = urllib.parse.urlsplit(url).path
    expected_suffix = f"/{name}"
    if not path.endswith(expected_suffix):
        return False
    return any(
        marker in path
        for marker in (
            f"/releases/v{version}/",
            f"/releases/download/v{version}/",
            f"/releases/uploader-v{version}/",
            f"/releases/download/uploader-v{version}/",
        )
    )


def _fetch_bounded(
    url: str,
    *,
    timeout_s: float,
    max_bytes: int,
    user_agent: str,
    opener: Callable | None,
) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": user_agent})
    open_fn = opener if opener is not None else urllib.request.urlopen
    with open_fn(req, timeout=timeout_s) as resp:  # noqa: S310 - HTTPS URLs validated upfront
        data = resp.read(max_bytes + 1)
    if len(data) > max_bytes:
        raise UpdateVerificationError("invalid_manifest", "更新元数据超过大小上限")
    return data


def _classify_fetch_error(exc: BaseException) -> str:
    if isinstance(exc, UpdateVerificationError):
        return exc.code
    if isinstance(exc, (TimeoutError, socket.timeout)):
        return "network"
    if isinstance(exc, urllib.error.URLError):
        reason = exc.reason
        if isinstance(reason, socket.gaierror):
            return "offline"
        return "network"
    return "network"


def fetch_signed_manifest(
    pairs: Sequence[tuple[str, str]],
    public_key_b64: str,
    *,
    deadline: float,
    user_agent: str = "cs2dak-updater",
    opener: Callable | None = None,
    allowed_hosts: frozenset[str] = ALLOWED_UPDATE_HOSTS,
) -> tuple[bytes, bytes, str]:
    """Fetch a paired (manifest, .sig) from the same source within a shared deadline.

    Verifies the detached Ed25519 signature over the exact raw manifest bytes
    before returning them. Never mixes a manifest from one source with a
    signature from another.
    """
    # Fail closed immediately when no built-in public key is configured.
    decode_ed25519_public_key(public_key_b64)
    if not pairs:
        raise UpdateVerificationError("network", "没有可用更新源")

    last_code = "network"
    saw_authenticity = False
    saw_offline = False

    for manifest_url, sig_url in pairs:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        try:
            validate_https_url(manifest_url, allowed_hosts=allowed_hosts)
            validate_https_url(sig_url, allowed_hosts=allowed_hosts)
            manifest_bytes = _fetch_bounded(
                manifest_url,
                timeout_s=max(0.1, remaining),
                max_bytes=MAX_MANIFEST_BYTES,
                user_agent=user_agent,
                opener=opener,
            )
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                last_code = "network"
                break
            sig_bytes = _fetch_bounded(
                sig_url,
                timeout_s=max(0.1, remaining),
                max_bytes=MAX_SIG_BYTES,
                user_agent=user_agent,
                opener=opener,
            )
            verify_detached_signature(manifest_bytes, sig_bytes, public_key_b64)
            return manifest_bytes, sig_bytes, manifest_url
        except Exception as exc:  # noqa: BLE001 - fall back to next paired source within budget
            code = _classify_fetch_error(exc)
            last_code = code
            if code == "authenticity":
                saw_authenticity = True
            elif code == "offline":
                saw_offline = True
            continue

    if saw_authenticity:
        raise UpdateVerificationError("authenticity", "更新清单签名验证失败，已拒绝安装")
    if saw_offline and last_code == "offline":
        raise UpdateVerificationError("offline", "当前处于离线状态或无法解析更新服务器")
    raise UpdateVerificationError(last_code, "无法从任何更新源获取并验证更新信息")


def parse_uploader_installer_manifest(
    manifest_bytes: bytes,
    *,
    current_version: str,
    manifest_url: str = "",
    expected_platform: str = "windows-x64",
    allowed_hosts: frozenset[str] = ALLOWED_UPDATE_HOSTS,
) -> UploaderInstallerAsset | None:
    return _parse_installer_manifest(
        manifest_bytes,
        current_version=current_version,
        manifest_url=manifest_url,
        expected_platform=expected_platform,
        allowed_hosts=allowed_hosts,
        schema=UPLOADER_MANIFEST_SCHEMA,
    )


STUDIO_MANIFEST_SCHEMA = "cs2-demo-analysis-kit/update-2"


def parse_studio_installer_manifest(
    manifest_bytes: bytes,
    *,
    current_version: str,
    manifest_url: str = "",
    expected_platform: str = "windows-x64",
    allowed_hosts: frozenset[str] = ALLOWED_UPDATE_HOSTS,
) -> UploaderInstallerAsset | None:
    return _parse_installer_manifest(
        manifest_bytes,
        current_version=current_version,
        manifest_url=manifest_url,
        expected_platform=expected_platform,
        allowed_hosts=allowed_hosts,
        schema=STUDIO_MANIFEST_SCHEMA,
    )


def _parse_installer_manifest(
    manifest_bytes: bytes,
    *,
    current_version: str,
    manifest_url: str,
    expected_platform: str,
    allowed_hosts: frozenset[str],
    schema: str,
) -> UploaderInstallerAsset | None:
    """Strictly parse a verified product distribution manifest.

    Returns ``None`` when already up to date. Raises ``UpdateVerificationError``
    on malformed manifests, wrong platform, prerelease candidates, or downgrades.
    """
    if expected_platform != "windows-x64":
        raise UpdateVerificationError("invalid_manifest", "当前平台不支持此自动更新包")
    current = parse_stable_semver(current_version)
    if current is None:
        raise UpdateVerificationError("invalid_manifest", "当前运行版本不是正式稳定版本")

    try:
        data = json.loads(manifest_bytes.decode("utf-8"))
    except (UnicodeDecodeError, ValueError) as exc:
        raise UpdateVerificationError("invalid_manifest", "更新清单不是有效的 UTF-8 JSON") from exc

    if not isinstance(data, dict):
        raise UpdateVerificationError("invalid_manifest", "更新清单格式无效")
    if data.get("schemaVersion") != schema:
        raise UpdateVerificationError("invalid_manifest", "更新清单 schema 版本不匹配")

    version = data.get("version")
    candidate = parse_stable_semver(version) if isinstance(version, str) else None
    if candidate is None:
        raise UpdateVerificationError("invalid_manifest", "更新清单版本不是正式稳定版本")

    order = compare_semver(candidate, current)
    if order == 0:
        return None
    if order < 0:
        raise UpdateVerificationError(
            "downgrade", f"拒绝降级更新：清单版本 {version} 低于当前版本 {current_version}"
        )

    assets = data.get("assets")
    if not isinstance(assets, dict):
        raise UpdateVerificationError("invalid_manifest", "更新清单缺少 assets 字段")
    installer = assets.get("windowsInstaller")
    if not isinstance(installer, dict):
        raise UpdateVerificationError("invalid_manifest", "更新清单缺少 Windows 安装器信息")

    if schema == STUDIO_MANIFEST_SCHEMA and (
        data.get("channel") != "stable"
        or installer.get("platform") != expected_platform
        or installer.get("name") != f"DAK-Studio-Setup-{version}.exe"
    ):
        raise UpdateVerificationError("invalid_manifest", "Studio 安装器渠道、平台或名称无效")

    name = installer.get("name")
    if not isinstance(name, str) or not SAFE_EXE_NAME_RE.fullmatch(name) or ".." in name:
        raise UpdateVerificationError("invalid_manifest", "安装器文件名无效")

    size = installer.get("size")
    if (
        isinstance(size, bool)
        or not isinstance(size, int)
        or size <= 0
        or size > MAX_INSTALLER_BYTES
    ):
        raise UpdateVerificationError("invalid_manifest", "安装器大小元数据无效")

    sha256 = installer.get("sha256")
    if not isinstance(sha256, str) or not SHA256_RE.fullmatch(sha256):
        raise UpdateVerificationError("invalid_manifest", "安装器 SHA-256 元数据无效")

    raw_urls = installer.get("urls")
    if not isinstance(raw_urls, list) or not raw_urls:
        raise UpdateVerificationError("invalid_manifest", "安装器缺少下载地址")
    urls: list[str] = []
    for raw_url in raw_urls:
        url = validate_https_url(raw_url, allowed_hosts=allowed_hosts)
        if (
            not _is_versioned_release_url(url, version, name)
            or (
                schema == STUDIO_MANIFEST_SCHEMA
                and f"/releases/uploader-v{version}/" in urllib.parse.urlsplit(url).path
            )
            or (
                schema == STUDIO_MANIFEST_SCHEMA
                and f"/releases/download/uploader-v{version}/" in urllib.parse.urlsplit(url).path
            )
        ):
            raise UpdateVerificationError("invalid_manifest", f"下载地址与目标版本不匹配：{url}")
        urls.append(url)

    return UploaderInstallerAsset(
        version=version,
        name=name,
        size=size,
        sha256=sha256.lower(),
        urls=tuple(urls),
        manifest_url=manifest_url,
    )


def crypto_self_test() -> dict:
    """Verify Ed25519 sign/verify and tamper rejection inside the current runtime."""
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

    private_key = Ed25519PrivateKey.generate()
    public_bytes = private_key.public_key().public_bytes_raw()
    public_key_b64 = base64.b64encode(public_bytes).decode("ascii")
    sample = b'{"schemaVersion":"cs2-demo-analysis-kit/uploader-distribution-1","version":"0.0.1"}'
    sig_b64 = base64.b64encode(private_key.sign(sample))
    verify_detached_signature(sample, sig_b64, public_key_b64)
    tampered = sample.replace(b"0.0.1", b"0.0.2")
    try:
        verify_detached_signature(tampered, sig_b64, public_key_b64)
    except UpdateVerificationError as exc:
        if exc.code != "authenticity":
            raise
    else:
        raise RuntimeError("Ed25519 self-test failed to reject tampered payload")
    return {"ok": True, "algorithm": "Ed25519"}

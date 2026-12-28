"""Studio-specific trust, launch and old-library boundary tests."""

import base64
import json
from pathlib import Path

import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from cs2dak import studio, studio_update
from cs2dak.studio_update import studio_install_info
from cs2dak.update_verify import (
    UpdateVerificationError,
    parse_studio_installer_manifest,
    parse_uploader_installer_manifest,
)
from cs2dak.uploader_update import ManagedInstallInfo, UploaderUpdateCoordinator
from cs2dak.updater import sha256_file


def studio_manifest(install: Path) -> bytes:
    return json.dumps(
        {
            "schemaVersion": "cs2-demo-analysis-kit/update-2",
            "channel": "stable",
            "version": "0.8.15",
            "assets": {
                "windows": {"name": "legacy.zip"},
                "windowsInstaller": {
                    "platform": "windows-x64",
                    "name": install.name,
                    "size": install.stat().st_size,
                    "sha256": sha256_file(install),
                    "urls": [f"https://dakupdate.starfie1d.top/releases/v0.8.15/{install.name}"],
                },
            },
        }
    ).encode()


def test_studio_manifest_rejects_wrong_product_platform_and_version(tmp_path):
    installer = tmp_path / "DAK-Studio-Setup-0.8.15.exe"
    installer.write_bytes(b"synthetic")
    raw = studio_manifest(installer)
    assert parse_studio_installer_manifest(raw, current_version="0.8.14").name == installer.name
    assert parse_studio_installer_manifest(raw, current_version="0.8.15") is None
    with pytest.raises(UpdateVerificationError, match="拒绝降级"):
        parse_studio_installer_manifest(raw, current_version="0.8.16")
    with pytest.raises(UpdateVerificationError, match="schema"):
        parse_uploader_installer_manifest(raw, current_version="0.8.14")
    with pytest.raises(UpdateVerificationError, match="平台"):
        parse_studio_installer_manifest(
            raw.replace(b"windows-x64", b"windows-arm64"), current_version="0.8.14"
        )
    with pytest.raises(UpdateVerificationError, match="版本"):
        parse_studio_installer_manifest(
            raw.replace(b"/v0.8.15/", b"/uploader-v0.8.15/"), current_version="0.8.14"
        )


def test_studio_uses_signed_staged_setup_and_rechecks_idle_and_bytes(tmp_path):
    updates = tmp_path / "updates"
    downloads = updates / "downloads"
    downloads.mkdir(parents=True)
    installer = downloads / "DAK-Studio-Setup-0.8.15.exe"
    installer.write_bytes(b"synthetic")
    key = Ed25519PrivateKey.generate()
    data = studio_manifest(installer)
    (updates / "staged-manifest.json").write_bytes(data)
    (updates / "staged-manifest.json.sig").write_bytes(base64.b64encode(key.sign(data)))
    events = []
    busy = True
    coordinator = UploaderUpdateCoordinator(
        tmp_path / "userdata",
        current_version="0.8.14",
        public_key_b64=base64.b64encode(key.public_key().public_bytes_raw()).decode(),
        install_detector=lambda: ManagedInstallInfo(True, "fixture", tmp_path / "program"),
        product="dak-studio",
        parse_manifest=parse_studio_installer_manifest,
        updates_root=updates,
        is_idle=lambda: not busy,
        begin_drain=lambda: events.append("drain"),
        cancel_drain=lambda: events.append("cancel"),
        request_exit=lambda: events.append("exit"),
        launcher=lambda _args: events.append("start") or 42,
    )
    assert coordinator.check()["status"] == "ready"
    coordinator.set_window_ready()
    assert events == []
    busy = False
    installer.write_bytes(b"tampering")
    assert coordinator.try_apply_if_idle()["status"] == "failed"
    assert events == ["drain", "cancel"]


def test_studio_lock_handoff_never_moves_legacy_files_or_permits_other_writer(tmp_path):
    data = tmp_path / "nested legacy runtime" / "userdata"
    data.mkdir(parents=True)
    marker = data / "tris"
    marker.mkdir()
    (marker / "ancient.tri").write_bytes(b"old asset")
    with studio._lock_managed_library(data):
        with pytest.raises(RuntimeError, match="另一个 DAK Studio"):
            studio._lock_managed_library(data)
        api = studio.StudioApi(data, library_locked=True)
        api.storage_record_put("fixture", "key", {"verified": True})
        api.close()
    assert (marker / "ancient.tri").read_bytes() == b"old asset"
    assert not (data.parent / "assets").exists()
    with studio._lock_managed_library(data):
        api = studio.StudioApi(data, library_locked=True)
        assert api.storage_record_get("fixture", "key") == {"verified": True}
        api.close()


def test_development_always_outside_managed_update(tmp_path):
    assert not studio_install_info(tmp_path).managed
    assert not hasattr(studio.StudioApi, "update_apply")
    assert not hasattr(studio.StudioApi, "update_start")


def test_managed_storage_override_cannot_alias_program_directory(tmp_path, monkeypatch):
    install = tmp_path / "program"
    install.mkdir()
    monkeypatch.setattr(studio_update.sys, "platform", "win32")
    monkeypatch.setattr(studio_update.sys, "frozen", True, raising=False)
    monkeypatch.setattr(
        studio_update,
        "studio_install_info",
        lambda *a, **k: ManagedInstallInfo(True, "test", install),
    )
    safe = tmp_path / "legacy" / "userdata"
    assert studio_update.managed_userdata(safe, override=safe) == safe.resolve()
    with pytest.raises(ValueError, match="不能相互包含"):
        studio_update.managed_userdata(safe, override=install / "_internal" / "userdata")


def test_unverifiable_install_record_never_falls_back_to_portable_storage(tmp_path, monkeypatch):
    monkeypatch.setattr(studio_update.sys, "platform", "win32")
    monkeypatch.setattr(studio_update.sys, "frozen", True, raising=False)
    monkeypatch.setattr(
        studio_update,
        "studio_install_info",
        lambda *a, **k: ManagedInstallInfo(False, "registry_unavailable"),
    )
    with pytest.raises(ValueError, match="安装记录无法读取"):
        studio_update.managed_userdata(tmp_path)

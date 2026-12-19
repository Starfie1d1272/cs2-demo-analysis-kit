"""Tests for shared Ed25519 manifest verification and Uploader Windows auto-update."""

from __future__ import annotations

import base64
import hashlib
import io
import json
import socket
import threading
import time
import urllib.error
from pathlib import Path

import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from cs2dak.rivalhub_uploader import UploaderApi
from cs2dak.update_verify import (
    UpdateVerificationError,
    compare_semver,
    crypto_self_test,
    fetch_signed_manifest,
    parse_stable_semver,
    parse_uploader_installer_manifest,
    verify_detached_signature,
)
from cs2dak.uploader_update import (
    ManagedInstallInfo,
    UploaderUpdateCoordinator,
    build_inno_update_args,
    detect_managed_install,
)


def _keypair() -> tuple[Ed25519PrivateKey, str]:
    private = Ed25519PrivateKey.generate()
    public_b64 = base64.b64encode(private.public_key().public_bytes_raw()).decode("ascii")
    return private, public_b64


def _sign(private: Ed25519PrivateKey, payload: bytes) -> bytes:
    return base64.b64encode(private.sign(payload))


def _manifest_bytes(
    version: str = "0.9.0",
    *,
    name: str | None = None,
    size: int = 12,
    sha256: str = "",
    urls: list[str] | None = None,
    schema: str = "cs2-demo-analysis-kit/uploader-distribution-1",
) -> bytes:
    exe_name = name or f"RivalHub-Demo-Uploader-Setup-{version}.exe"
    default_hash = sha256 or hashlib.sha256(b"installer-ok").hexdigest()
    default_urls = urls or [
        f"https://dakupdate.starfie1d.top/releases/v{version}/{exe_name}",
        f"https://github.com/Starfie1d1272/cs2-demo-analysis-kit/releases/download/v{version}/{exe_name}",
    ]
    return json.dumps(
        {
            "schemaVersion": schema,
            "version": version,
            "assets": {
                "windowsInstaller": {
                    "name": exe_name,
                    "size": size,
                    "sha256": default_hash,
                    "urls": default_urls,
                }
            },
        }
    ).encode("utf-8")


class _FakeResponse(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()


def test_semver_helpers_reject_prerelease_and_order_strictly():
    assert parse_stable_semver("0.8.14") == (0, 8, 14)
    assert parse_stable_semver("0.9.0-rc.1") is None
    assert parse_stable_semver("v0.9.0") is None
    assert parse_stable_semver("01.0.0") is None
    assert compare_semver((0, 8, 14), (0, 9, 0)) == -1
    assert compare_semver((1, 0, 0), (1, 0, 0)) == 0
    assert compare_semver((1, 0, 1), (1, 0, 0)) == 1


def test_crypto_self_test_passes():
    assert crypto_self_test() == {"ok": True, "algorithm": "Ed25519"}


def test_verify_signature_rejects_missing_key_tampering_and_wrong_key():
    private, public_b64 = _keypair()
    _, other_public_b64 = _keypair()
    payload = _manifest_bytes("0.9.0")
    sig = _sign(private, payload)

    verify_detached_signature(payload, sig, public_b64)

    with pytest.raises(UpdateVerificationError) as exc:
        verify_detached_signature(payload, sig, "")
    assert exc.value.code == "unconfigured"

    with pytest.raises(UpdateVerificationError) as exc:
        verify_detached_signature(payload.replace(b"0.9.0", b"0.9.1"), sig, public_b64)
    assert exc.value.code == "authenticity"

    with pytest.raises(UpdateVerificationError) as exc:
        verify_detached_signature(payload, sig, other_public_b64)
    assert exc.value.code == "authenticity"

    with pytest.raises(UpdateVerificationError) as exc:
        verify_detached_signature(payload, b"not-base64!!!", public_b64)
    assert exc.value.code == "authenticity"


def test_fetch_signed_manifest_falls_back_within_pair_and_never_mixes():
    private, public_b64 = _keypair()
    good_manifest = _manifest_bytes("0.9.0")
    good_sig = _sign(private, good_manifest)
    stale_sig = _sign(private, _manifest_bytes("0.8.99"))

    r2_manifest = "https://dakupdate.starfie1d.top/releases/uploader/latest.json"
    r2_sig = r2_manifest + ".sig"
    gh_manifest = "https://github.com/Starfie1d1272/cs2-demo-analysis-kit/releases/latest/download/uploader-manifest.json"
    gh_sig = gh_manifest + ".sig"

    table = {
        r2_manifest: good_manifest,
        r2_sig: stale_sig,  # mismatched pair on R2 must NOT mix with GH sig
        gh_manifest: good_manifest,
        gh_sig: good_sig,
    }
    calls: list[str] = []

    def opener(req, timeout):
        calls.append(req.full_url)
        return _FakeResponse(table[req.full_url])

    got_bytes, got_sig, got_url = fetch_signed_manifest(
        [(r2_manifest, r2_sig), (gh_manifest, gh_sig)],
        public_b64,
        deadline=time.monotonic() + 5.0,
        opener=opener,
    )
    assert got_bytes == good_manifest
    assert got_sig == good_sig
    assert got_url == gh_manifest
    assert calls == [r2_manifest, r2_sig, gh_manifest, gh_sig]


def test_fetch_signed_manifest_classifies_offline_and_authenticity():
    _, public_b64 = _keypair()
    url = "https://dakupdate.starfie1d.top/releases/uploader/latest.json"

    def offline_opener(req, timeout):
        raise urllib.error.URLError(socket.gaierror("offline"))

    with pytest.raises(UpdateVerificationError) as exc:
        fetch_signed_manifest(
            [(url, url + ".sig")],
            public_b64,
            deadline=time.monotonic() + 5.0,
            opener=offline_opener,
        )
    assert exc.value.code == "offline"


def test_fetch_signed_manifest_shared_deadline_stops_fallback():
    _, public_b64 = _keypair()
    calls: list[str] = []

    def slow_opener(req, timeout):
        calls.append(req.full_url)
        raise TimeoutError("timed out")

    with pytest.raises(UpdateVerificationError) as exc:
        fetch_signed_manifest(
            [
                (
                    "https://dakupdate.starfie1d.top/releases/uploader/latest.json",
                    "https://dakupdate.starfie1d.top/releases/uploader/latest.json.sig",
                ),
                (
                    "https://github.com/Starfie1d1272/cs2-demo-analysis-kit/releases/latest/download/uploader-manifest.json",
                    "https://github.com/Starfie1d1272/cs2-demo-analysis-kit/releases/latest/download/uploader-manifest.json.sig",
                ),
            ],
            public_b64,
            deadline=time.monotonic() - 0.1,
            opener=slow_opener,
        )
    assert exc.value.code == "network"
    assert calls == []


def test_parse_manifest_enforces_version_platform_and_url_binding():
    # Up to date
    assert (
        parse_uploader_installer_manifest(_manifest_bytes("0.8.14"), current_version="0.8.14")
        is None
    )
    # Downgrade rejected
    with pytest.raises(UpdateVerificationError) as exc:
        parse_uploader_installer_manifest(_manifest_bytes("0.8.13"), current_version="0.8.14")
    assert exc.value.code == "downgrade"
    # Wrong platform rejected
    with pytest.raises(UpdateVerificationError) as exc:
        parse_uploader_installer_manifest(
            _manifest_bytes("0.9.0"),
            current_version="0.8.14",
            expected_platform="macos-arm64",
        )
    assert exc.value.code == "invalid_manifest"
    # Wrong schema rejected
    with pytest.raises(UpdateVerificationError) as exc:
        parse_uploader_installer_manifest(
            _manifest_bytes("0.9.0", schema="wrong-schema"),
            current_version="0.8.14",
        )
    assert exc.value.code == "invalid_manifest"
    # Mismatched version URL rejected
    with pytest.raises(UpdateVerificationError) as exc:
        parse_uploader_installer_manifest(
            _manifest_bytes(
                "0.9.0",
                urls=[
                    "https://dakupdate.starfie1d.top/releases/v0.8.14/RivalHub-Demo-Uploader-Setup-0.9.0.exe"
                ],
            ),
            current_version="0.8.14",
        )
    assert exc.value.code == "invalid_manifest"
    # Untrusted host rejected
    with pytest.raises(UpdateVerificationError) as exc:
        parse_uploader_installer_manifest(
            _manifest_bytes(
                "0.9.0",
                urls=[
                    "https://evil.example/releases/v0.9.0/RivalHub-Demo-Uploader-Setup-0.9.0.exe"
                ],
            ),
            current_version="0.8.14",
        )
    assert exc.value.code == "invalid_manifest"
    # Prerelease rejected
    with pytest.raises(UpdateVerificationError) as exc:
        parse_uploader_installer_manifest(_manifest_bytes("0.9.0-rc.1"), current_version="0.8.14")
    assert exc.value.code == "invalid_manifest"


def test_detect_managed_install_distinguishes_managed_and_portable(tmp_path: Path):
    install_dir = tmp_path / "Programs" / "RivalHub Demo Uploader"
    exe = install_dir / "rivalhub-demo-uploader.exe"
    userdata = tmp_path / "userdata"

    managed = detect_managed_install(
        userdata,
        platform="win32",
        frozen=True,
        channel="stable",
        executable=exe,
        registry_reader=lambda: (str(install_dir), "0.8.14"),
    )
    assert managed.managed is True
    assert managed.install_dir == install_dir.resolve(strict=False)

    unmarked = detect_managed_install(
        userdata,
        platform="win32",
        frozen=True,
        executable=exe,
        registry_reader=lambda: (str(install_dir), "0.8.14"),
    )
    assert unmarked.managed is False
    assert unmarked.reason == "non_stable_channel"

    portable = detect_managed_install(
        userdata,
        platform="win32",
        frozen=True,
        channel="stable",
        executable=tmp_path / "Portable" / "rivalhub-demo-uploader.exe",
        registry_reader=lambda: (str(install_dir), "0.8.14"),
    )
    assert portable.managed is False
    assert portable.reason == "unmanaged_or_portable"

    no_record = detect_managed_install(
        userdata,
        platform="win32",
        frozen=True,
        channel="stable",
        executable=exe,
        registry_reader=lambda: (None, None),
    )
    assert no_record.managed is False
    assert no_record.reason == "unmanaged_or_portable"

    dev = detect_managed_install(
        userdata,
        platform="win32",
        frozen=False,
        executable=exe,
        registry_reader=lambda: (str(install_dir), "0.8.14"),
    )
    assert dev.managed is False
    assert dev.reason == "development"

    rc = detect_managed_install(
        userdata,
        platform="win32",
        frozen=True,
        channel="rc",
        executable=exe,
        registry_reader=lambda: (str(install_dir), "0.8.14"),
    )
    assert rc.managed is False
    assert rc.reason == "non_stable_channel"


def test_build_inno_update_args_uses_safe_silent_relaunch_argv(tmp_path: Path):
    installer = tmp_path / "RivalHub-Demo-Uploader-Setup-0.9.0.exe"
    installer.write_bytes(b"exe")
    install_dir = tmp_path / "安装 目录"
    log_path = tmp_path / "setup.log"

    args = build_inno_update_args(installer, install_dir, log_path, "abc123")
    assert args[0] == str(installer)
    assert "/SILENT" in args
    assert "/SP-" in args
    assert "/NORESTART" in args
    assert "/CLOSEAPPLICATIONS" in args
    assert "/NORESTARTAPPLICATIONS" in args
    assert f"/DIR={install_dir}" in args
    assert f"/LOG={log_path}" in args
    assert "/DAK_UPDATE_RELAUNCH=1" in args
    assert "/DAK_UPDATE_ID=abc123" in args
    assert "/VERYSILENT" not in args


def test_coordinator_respects_busy_state_launches_once_and_guards_loops(
    tmp_path: Path, monkeypatch
):
    private, public_b64 = _keypair()
    installer_bytes = b"installer-ok"
    installer_sha = hashlib.sha256(installer_bytes).hexdigest()
    manifest = _manifest_bytes("0.9.0", size=len(installer_bytes), sha256=installer_sha)
    sig = _sign(private, manifest)
    install_dir = tmp_path / "app"
    manifest_url = "https://dakupdate.starfie1d.top/releases/uploader/latest.json"

    def opener(req, timeout):
        if req.full_url.endswith(".sig"):
            return _FakeResponse(sig)
        return _FakeResponse(manifest)

    def fake_download(urls, dest, **kwargs):
        dest.write_bytes(installer_bytes)
        return dest

    monkeypatch.setattr("cs2dak.uploader_update.download_with_fallback", fake_download)

    busy = {"active": True}
    launched: list[list[str]] = []
    drained: list[str] = []
    exited: list[bool] = []

    coord = UploaderUpdateCoordinator(
        tmp_path / "userdata",
        current_version="0.8.14",
        public_key_b64=public_b64,
        manifest_pairs=[(manifest_url, manifest_url + ".sig")],
        is_idle=lambda: not busy["active"],
        begin_drain=lambda: drained.append("begin"),
        cancel_drain=lambda: drained.append("cancel"),
        request_exit=lambda: exited.append(True),
        install_detector=lambda: ManagedInstallInfo(
            managed=True, reason="inno_managed", install_dir=install_dir, installed_version="0.8.14"
        ),
        launcher=lambda args: (launched.append(args), 4321)[1],
        opener=opener,
        platform="win32",
    )

    assert coord.check()["status"] == "available"
    assert coord.download_and_prepare()["status"] == "ready"
    # Window not ready yet -> must NOT launch Inno
    busy["active"] = False
    assert coord.try_apply_if_idle()["status"] == "ready"
    assert launched == []

    # Active batch prevents launch even after window is ready
    busy["active"] = True
    coord.set_window_ready()
    assert coord.try_apply_if_idle()["status"] == "ready"
    assert launched == []
    assert exited == []

    # Once idle, drains, verifies, launches Inno, and requests orderly exit
    busy["active"] = False
    assert coord.try_apply_if_idle()["status"] == "installing"
    assert len(launched) == 1
    assert "/DAK_UPDATE_RELAUNCH=1" in launched[0]
    assert drained == ["begin"]
    assert exited == [True]

    # Duplicate apply call is a no-op (single executor guard)
    coord.try_apply_if_idle()
    assert len(launched) == 1

    # Restarting at same old version triggers anti-loop guard instead of infinite relaunch
    coord2 = UploaderUpdateCoordinator(
        tmp_path / "userdata",
        current_version="0.8.14",
        public_key_b64=public_b64,
        manifest_pairs=[(manifest_url, manifest_url + ".sig")],
        install_detector=lambda: ManagedInstallInfo(
            managed=True, reason="inno_managed", install_dir=install_dir, installed_version="0.8.14"
        ),
        launcher=lambda args: (launched.append(args), 4321)[1],
        opener=opener,
        platform="win32",
    )
    guarded = coord2.check()
    assert guarded["status"] == "failed"
    assert guarded["errorCode"] == "loop_guard"
    assert guarded["canRetry"] is True


def test_uploader_sends_x_uploader_version_header(tmp_path: Path):
    api = UploaderApi(tmp_path)
    api.configure("https://match.example.org")
    seen_headers: list[dict] = []

    class _Resp:
        status = 200
        headers = {}
        data = b'{"ok":true}'

    class _Transport:
        def request(self, origin, path, method, headers, body):
            seen_headers.append(dict(headers))
            return _Resp()

        def close(self):
            pass

    api._transport = _Transport()
    try:
        result = api.request("/pairing/start", "POST", {})
        assert result["status"] == 200
        assert seen_headers[0]["X-Uploader-Version"]
        assert api._active_requests == 0
    finally:
        api.close()


def test_coordinator_unconfigured_key_fails_closed(tmp_path: Path):
    coord = UploaderUpdateCoordinator(
        tmp_path / "userdata",
        current_version="0.8.14",
        public_key_b64="",
        install_detector=lambda: ManagedInstallInfo(
            managed=True,
            reason="inno_managed",
            install_dir=tmp_path / "app",
            installed_version="0.8.14",
        ),
        platform="win32",
    )
    state = coord.check()
    assert state["status"] == "unconfigured"
    assert state["errorCode"] == "unconfigured"
    assert state["canRetry"] is False


def test_drain_blocks_new_export_and_evidence_submission(tmp_path: Path):
    api = UploaderApi(tmp_path)
    api.configure("https://match.example.org")
    demo = tmp_path / "sample.dem"
    demo.write_bytes(b"demo")
    api._files["abc"] = demo
    api._begin_drain()
    try:
        with pytest.raises(RuntimeError, match="更新"):
            api.start_export("abc")
        assert api.set_busy(True) is False
        res = api.request("/evidence", "POST", {"x": 1})
        assert res["status"] == 409
        assert res["body"]["error"]["code"] == "UPDATE_IN_PROGRESS"
        assert threading.current_thread().is_alive()
    finally:
        api.close()


def test_cached_staged_manifest_is_reverified_on_restart(tmp_path: Path, monkeypatch):
    private, public_b64 = _keypair()
    installer_bytes = b"installer-ok"
    installer_sha = hashlib.sha256(installer_bytes).hexdigest()
    manifest = _manifest_bytes("0.9.0", size=len(installer_bytes), sha256=installer_sha)
    sig = _sign(private, manifest)
    install_dir = tmp_path / "app"
    userdata = tmp_path / "userdata"
    manifest_url = "https://dakupdate.starfie1d.top/releases/uploader/latest.json"

    def opener(req, timeout):
        return _FakeResponse(sig if req.full_url.endswith(".sig") else manifest)

    def fake_download(urls, dest, **kwargs):
        dest.write_bytes(installer_bytes)
        return dest

    monkeypatch.setattr("cs2dak.uploader_update.download_with_fallback", fake_download)
    coord = UploaderUpdateCoordinator(
        userdata,
        current_version="0.8.14",
        public_key_b64=public_b64,
        manifest_pairs=[(manifest_url, manifest_url + ".sig")],
        install_detector=lambda: ManagedInstallInfo(
            managed=True, reason="inno_managed", install_dir=install_dir, installed_version="0.8.14"
        ),
        opener=opener,
        platform="win32",
    )
    assert coord.check()["status"] == "available"
    assert coord.download_and_prepare()["status"] == "ready"
    assert (userdata / "updates" / "staged-manifest.json").is_file()
    assert (userdata / "updates" / "staged-manifest.json.sig").is_file()

    # Tamper cached manifest -> restart MUST reject cache and clear it
    (userdata / "updates" / "staged-manifest.json").write_bytes(
        manifest.replace(b"0.9.0", b"0.9.1")
    )
    coord2 = UploaderUpdateCoordinator(
        userdata,
        current_version="0.8.14",
        public_key_b64=public_b64,
        manifest_pairs=[(manifest_url, manifest_url + ".sig")],
        install_detector=lambda: ManagedInstallInfo(
            managed=True, reason="inno_managed", install_dir=install_dir, installed_version="0.8.14"
        ),
        opener=lambda req, timeout: (_ for _ in ()).throw(
            urllib.error.URLError(socket.gaierror("offline"))
        ),
        platform="win32",
    )
    res = coord2.check()
    assert res["status"] == "failed"
    assert res["errorCode"] == "offline"
    assert not (userdata / "updates" / "staged-manifest.json").exists()
    assert not (userdata / "updates" / "staged-manifest.json.sig").exists()


def test_cancel_before_download_is_not_overwritten(tmp_path: Path):
    private, public_b64 = _keypair()
    manifest = _manifest_bytes("0.9.0")
    sig = _sign(private, manifest)
    manifest_url = "https://dakupdate.starfie1d.top/releases/uploader/latest.json"
    coord = UploaderUpdateCoordinator(
        tmp_path / "userdata",
        current_version="0.8.14",
        public_key_b64=public_b64,
        manifest_pairs=[(manifest_url, manifest_url + ".sig")],
        install_detector=lambda: ManagedInstallInfo(
            managed=True,
            reason="inno_managed",
            install_dir=tmp_path / "app",
            installed_version="0.8.14",
        ),
        opener=lambda req, timeout: _FakeResponse(
            sig if req.full_url.endswith(".sig") else manifest
        ),
        platform="win32",
    )
    assert coord.check()["status"] == "available"
    assert coord.cancel()["status"] == "cancelled"
    assert coord.download_and_prepare()["status"] == "cancelled"


def test_set_busy_blocks_update_handoff_until_batch_finishes(tmp_path: Path):
    api = UploaderApi(tmp_path)
    assert api._is_idle() is True
    assert api.set_busy(True, "pairing-1") is True
    assert api.set_busy(True, "pairing-2") is True
    assert api.set_busy(False, "pairing-1") is True
    # Releasing old token must NOT clear the newer active operation.
    assert api._is_idle() is False
    assert api.set_busy(False, "pairing-2") is True
    assert api._is_idle() is True
    api.close()


def test_cancel_during_download_prevents_staging_and_ready_transition(tmp_path: Path, monkeypatch):
    private, public_b64 = _keypair()
    installer_bytes = b"installer-ok"
    installer_sha = hashlib.sha256(installer_bytes).hexdigest()
    manifest = _manifest_bytes("0.9.0", size=len(installer_bytes), sha256=installer_sha)
    sig = _sign(private, manifest)
    userdata = tmp_path / "userdata"
    manifest_url = "https://dakupdate.starfie1d.top/releases/uploader/latest.json"

    coord = UploaderUpdateCoordinator(
        userdata,
        current_version="0.8.14",
        public_key_b64=public_b64,
        manifest_pairs=[(manifest_url, manifest_url + ".sig")],
        install_detector=lambda: ManagedInstallInfo(
            managed=True,
            reason="inno_managed",
            install_dir=tmp_path / "app",
            installed_version="0.8.14",
        ),
        opener=lambda req, timeout: _FakeResponse(
            sig if req.full_url.endswith(".sig") else manifest
        ),
        platform="win32",
    )

    def fake_download_then_cancel(urls, dest, **kwargs):
        dest.write_bytes(installer_bytes)
        coord.cancel()
        return dest

    monkeypatch.setattr("cs2dak.uploader_update.download_with_fallback", fake_download_then_cancel)
    assert coord.check()["status"] == "available"
    result = coord.download_and_prepare()
    assert result["status"] == "cancelled"
    assert not (userdata / "updates" / "staged-manifest.json").exists()
    assert not (userdata / "updates" / "staged-manifest.json.sig").exists()


def test_single_instance_lock_prevents_second_holder(tmp_path: Path):
    from cs2dak.uploader_update import acquire_single_instance_lock

    lock_path = tmp_path / "uploader.instance.lock"
    first = acquire_single_instance_lock(lock_path)
    assert first is not None
    try:
        second = acquire_single_instance_lock(lock_path)
        assert second is None
    finally:
        first.close()
    third = acquire_single_instance_lock(lock_path)
    assert third is not None
    third.close()


def test_sign_script_rejects_empty_verify_public_key(tmp_path: Path):
    import subprocess
    import sys

    manifest = tmp_path / "m.json"
    out = tmp_path / "m.sig"
    manifest.write_text("{}", encoding="utf-8")
    proc = subprocess.run(
        [
            sys.executable,
            str(Path(__file__).resolve().parents[2] / "scripts" / "sign-update-manifest.py"),
            str(manifest),
            str(out),
            "--verify-public-key",
            "",
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode != 0
    assert not out.exists()


def test_independent_uploader_tag_urls_and_version_source():
    from cs2dak.update_verify import _is_versioned_release_url
    from cs2dak.uploader_update import read_uploader_version

    name = "RivalHub-Demo-Uploader-Setup-1.0.0.exe"
    assert _is_versioned_release_url(
        f"https://dakupdate.starfie1d.top/releases/uploader-v1.0.0/{name}", "1.0.0", name
    )
    assert _is_versioned_release_url(
        f"https://github.com/Starfie1d1272/cs2-demo-analysis-kit/releases/download/uploader-v1.0.0/{name}",
        "1.0.0",
        name,
    )
    expected = json.loads(
        (
            Path(__file__).resolve().parents[2] / "apps" / "rivalhub-uploader" / "package.json"
        ).read_text(encoding="utf-8")
    )["version"]
    assert read_uploader_version() == expected


def test_loop_guarded_cached_version_still_discovers_newer_hotfix(tmp_path: Path, monkeypatch):
    from cs2dak.uploader_update import OFFICIAL_RELEASE_PAGE

    assert "q=uploader-v" in OFFICIAL_RELEASE_PAGE
    private, public_b64 = _keypair()
    old_bytes = b"installer-101"
    old_manifest = _manifest_bytes(
        "1.0.1", size=len(old_bytes), sha256=hashlib.sha256(old_bytes).hexdigest()
    )
    old_sig = _sign(private, old_manifest)
    hotfix_bytes = b"installer-102"
    hotfix_manifest = _manifest_bytes(
        "1.0.2", size=len(hotfix_bytes), sha256=hashlib.sha256(hotfix_bytes).hexdigest()
    )
    hotfix_sig = _sign(private, hotfix_manifest)
    from cs2dak.updater import updates_dir

    userdata = tmp_path / "userdata"
    updates = userdata / "updates"
    updates.mkdir(parents=True)
    cache_dir = updates_dir(updates)
    (cache_dir / "RivalHub-Demo-Uploader-Setup-1.0.1.exe").write_bytes(old_bytes)
    (updates / "staged-manifest.json").write_bytes(old_manifest)
    (updates / "staged-manifest.json.sig").write_bytes(old_sig)
    (updates / "last-attempt.json").write_text(
        json.dumps({"version": "1.0.1", "status": "failed"}), encoding="utf-8"
    )
    manifest_url = "https://dakupdate.starfie1d.top/releases/uploader/latest.json"
    coord = UploaderUpdateCoordinator(
        userdata,
        current_version="1.0.0",
        public_key_b64=public_b64,
        manifest_pairs=[(manifest_url, manifest_url + ".sig")],
        install_detector=lambda: ManagedInstallInfo(
            managed=True,
            reason="inno_managed",
            install_dir=tmp_path / "app",
            installed_version="1.0.0",
        ),
        opener=lambda req, timeout: _FakeResponse(
            hotfix_sig if req.full_url.endswith(".sig") else hotfix_manifest
        ),
        platform="win32",
    )
    state = coord.check()
    assert state["status"] == "available"
    assert state["targetVersion"] == "1.0.2"
    assert not (updates / "staged-manifest.json").exists()
    assert not (cache_dir / "RivalHub-Demo-Uploader-Setup-1.0.1.exe").exists()


def test_github_manifest_fallback_when_r2_unavailable(tmp_path: Path):
    from cs2dak.uploader_update import GITHUB_RELEASES_API

    private, public_b64 = _keypair()
    gh_tag = "uploader-v1.0.2"
    gh_manifest_url = f"https://github.com/Starfie1d1272/cs2-demo-analysis-kit/releases/download/{gh_tag}/uploader-manifest.json"
    gh_installer_url = f"https://github.com/Starfie1d1272/cs2-demo-analysis-kit/releases/download/{gh_tag}/RivalHub-Demo-Uploader-Setup-1.0.2.exe"
    manifest = _manifest_bytes("1.0.2", urls=[gh_installer_url])
    sig = _sign(private, manifest)
    api_payload = json.dumps(
        [
            {"tag_name": "v0.8.15", "draft": False, "prerelease": False},
            {"tag_name": "uploader-v1.0.3", "draft": True, "prerelease": False},
            {"tag_name": "uploader-v1.0.2", "draft": False, "prerelease": False},
        ]
    ).encode("utf-8")

    def opener(req, timeout):
        url = req.full_url
        if "dakupdate.starfie1d.top" in url:
            raise urllib.error.URLError(socket.gaierror("r2 down"))
        if url == GITHUB_RELEASES_API:
            return _FakeResponse(api_payload)
        if url == gh_manifest_url:
            return _FakeResponse(manifest)
        if url == gh_manifest_url + ".sig":
            return _FakeResponse(sig)
        raise AssertionError(f"Unexpected URL: {url}")

    coord = UploaderUpdateCoordinator(
        tmp_path / "userdata",
        current_version="1.0.0",
        public_key_b64=public_b64,
        install_detector=lambda: ManagedInstallInfo(
            managed=True,
            reason="inno_managed",
            install_dir=tmp_path / "app",
            installed_version="1.0.0",
        ),
        opener=opener,
        platform="win32",
    )
    state = coord.check()
    assert state["status"] == "available"
    assert state["targetVersion"] == "1.0.2"


def test_force_recheck_reuses_single_non_overlapping_worker(tmp_path: Path, monkeypatch):
    entered = threading.Event()
    release = threading.Event()
    active = 0
    max_active = 0
    lock = threading.Lock()
    calls = 0

    coord = UploaderUpdateCoordinator(
        tmp_path / "userdata",
        current_version="1.0.0",
        public_key_b64="",
        install_detector=lambda: ManagedInstallInfo(
            managed=True,
            reason="inno_managed",
            install_dir=tmp_path / "app",
            installed_version="1.0.0",
        ),
        platform="win32",
    )

    def fake_check(**kwargs):
        nonlocal active, max_active, calls
        with lock:
            calls += 1
            active += 1
            max_active = max(max_active, active)
            call_no = calls
        try:
            if call_no == 1:
                entered.set()
                release.wait(timeout=5)
            return coord._set_state(status="up_to_date", managed=True)
        finally:
            with lock:
                active -= 1

    monkeypatch.setattr(coord, "check", fake_check)
    coord.start_background_flow()
    assert entered.wait(timeout=2)
    first_worker = coord._worker
    state = coord.request_check()
    assert state["status"] == "checking"
    assert coord._worker is first_worker
    release.set()
    first_worker.join(timeout=2)
    assert not first_worker.is_alive()
    assert calls == 2
    assert max_active == 1

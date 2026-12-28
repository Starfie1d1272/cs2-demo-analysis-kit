import { useEffect, useRef, useState } from 'react';
import { checkForUpdate, type UpdateInfo } from '../lib/update';
import { checkForUpdateViaBridge } from '../lib/updater-bridge';

export function useDesktopUpdates({ onError }: { onError: (message: string) => void }) {
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [dismissedVersion, setDismissedVersion] = useState<string | null>(null);
  const [showLatestMsg, setShowLatestMsg] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(false);
  const request = useRef(0);
  async function doCheckUpdate() {
    const id = ++request.current;
    if (timer.current) clearTimeout(timer.current);
    setCheckingUpdate(true);
    setShowLatestMsg(false);
    try {
      // 桌面壳优先走 Python 桥（urllib，无 CORS），dev 退浏览器 fetch。
      const bridge = await checkForUpdateViaBridge();
      if (!mounted.current || id !== request.current) return;
      const info = bridge.checked ? bridge.update : await checkForUpdate();
      if (!mounted.current || id !== request.current) return;
      setUpdate(info);
      if (!info && bridge.current !== false) {
        setShowLatestMsg(true);
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => setShowLatestMsg(false), 3000);
      }
    } catch (error) {
      if (mounted.current && id === request.current)
        onError(`检查更新失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      if (mounted.current && id === request.current) setCheckingUpdate(false);
    }
  }

  useEffect(() => {
    mounted.current = true;
    const checkWhenReady = () => void doCheckUpdate();
    if (window.pywebview?.api) checkWhenReady();
    else window.addEventListener('pywebviewready', checkWhenReady, { once: true });
    return () => {
      window.removeEventListener('pywebviewready', checkWhenReady);
      mounted.current = false;
      request.current++;
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);
  return {
    update,
    checkingUpdate,
    dismissedVersion,
    setDismissedVersion,
    showLatestMsg,
    doCheckUpdate,
  };
}

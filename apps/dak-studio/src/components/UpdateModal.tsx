import { X, Download, ExternalLink } from 'lucide-react';
import { type UpdateInfo, RELEASES_PAGE } from '../lib/update';
import { Changelog } from './Changelog';

interface Props {
  update: UpdateInfo;
  onDismiss: () => void;
}

/**
 * 发现新版本弹窗：显示 changelog（markdown 渲染）+ 手动下载。
 * 安装说明仅留在 GitHub Release 页，弹窗只展示变更内容。
 * 弹窗关闭后侧栏仍保留更新入口（UpdateControl）。
 */
export function UpdateModal({ update, onDismiss }: Props) {
  return (
    <div
      className="stu-modal-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onDismiss();
      }}
    >
      <div className="stu-dialog stu-dialog-update" role="dialog" aria-label="发现新版本">
        <div className="stu-modal-header">
          <Download size={18} />
          <span>新版本 v{update.latest} 可用</span>
          <button type="button" className="stu-modal-close" onClick={onDismiss}>
            <X size={16} />
          </button>
        </div>

        <div className="stu-modal-body">
          {update.notes ? (
            <Changelog markdown={update.notes} />
          ) : (
            <p className="stu-text-dim">查看 GitHub Release 了解更新内容</p>
          )}
        </div>

        <div className="stu-modal-footer">
          <div className="stu-modal-actions">
            <a
              className="stu-btn stu-btn-primary"
              href={update.url || RELEASES_PAGE}
              target="_blank"
              rel="noreferrer"
            >
              <ExternalLink size={14} /> 手动下载
            </a>
            <button type="button" className="stu-btn stu-btn-ghost" onClick={onDismiss}>
              稍后提醒
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

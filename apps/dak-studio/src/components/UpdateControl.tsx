import type { UpdateInfo } from '../lib/update';
import { RELEASES_PAGE } from '../lib/update';

export function UpdateControl({ update }: { update: UpdateInfo }) {
  return (
    <a
      className="stu-update-link"
      href={update.url || RELEASES_PAGE}
      target="_blank"
      rel="noreferrer"
    >
      新版本 v{update.latest} 可下载
    </a>
  );
}

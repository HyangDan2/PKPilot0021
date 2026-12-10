import { useEffect } from 'react';
import { APP_INFO } from '../core/appInfo';
import { Icons } from './Icons';

interface Props {
  onClose: () => void;
}

/**
 * About SONALUX (D-08).
 *
 * The first screen a person checks to see what build they are running: product,
 * product id, version, organisation and the pinned upstream, in one place.
 */
export function AboutDialog({ onClose }: Props) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="SONALUX 정보" data-testid="about-dialog" onClick={onClose}>
      <div className="about-dialog" onClick={(event) => event.stopPropagation()}>
        <div className="about-head">
          <span className="brand-mark about-mark">
            <Icons.sparkle size={22} />
          </span>
          <div>
            <h2>{APP_INFO.name}</h2>
            <p>{APP_INFO.subtitle}</p>
          </div>
          <button className="btn icon about-close" onClick={onClose} aria-label="닫기" data-testid="about-close">
            <Icons.close size={15} />
          </button>
        </div>

        <p className="about-slogan">{APP_INFO.slogan}</p>
        <p className="about-desc">{APP_INFO.description}</p>

        <dl className="about-grid">
          <div>
            <dt>Product</dt>
            <dd>{APP_INFO.name}</dd>
          </div>
          <div>
            <dt>Product ID</dt>
            <dd data-testid="about-product-id">{APP_INFO.productId}</dd>
          </div>
          <div>
            <dt>Version</dt>
            <dd data-testid="about-version">{APP_INFO.version}</dd>
          </div>
          <div>
            <dt>Organization</dt>
            <dd>{APP_INFO.organization}</dd>
          </div>
          <div>
            <dt>Upstream</dt>
            <dd>
              {APP_INFO.upstream.product} · {APP_INFO.upstream.repo} @ {APP_INFO.upstream.short}
            </dd>
          </div>
          <div>
            <dt>Third-party</dt>
            <dd>{APP_INFO.docs.thirdParty}</dd>
          </div>
        </dl>

        <p className="about-foot">
          음원은 사용자의 기기에서만 처리됩니다. 렌더링은 로컬 컴패니언과 FFmpeg가 맡고, 완성된 파일은 사용자가 고른 폴더에만
          저장됩니다.
        </p>
      </div>
    </div>
  );
}

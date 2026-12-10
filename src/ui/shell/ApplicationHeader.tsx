import { useEffect, useRef, useState } from 'react';
import { Icons } from '../../components/Icons';
import { ThemeToggle } from '../../components/ThemeToggle';
import { useTheme } from '../../hooks/useTheme';
import type { LayoutMode } from '../../hooks/useLayoutMode';

export type Workspace = 'projects' | 'studio' | 'library' | 'queue' | 'exports';

const navigation = [
  { id: 'projects', name: 'Projects' }, { id: 'studio', name: 'Studio' },
  { id: 'queue', name: 'Queue' }, { id: 'exports', name: 'Exports' },
] as const;

interface Props {
  workspace: Workspace;
  layout: LayoutMode;
  server: boolean;
  onNavigate: (workspace: Workspace) => void;
  onImport: () => void;
  onDownloadProject: () => void;
  onNew: () => void;
  onAbout: () => void;
}

export function ApplicationHeader({ workspace, layout, server, onNavigate, onImport, onDownloadProject, onNew, onAbout }: Props) {
  const [menu, setMenu] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const { theme, toggleTheme } = useTheme();
  useEffect(() => {
    if (!menu) return;
    const closeOutside = (event: PointerEvent) => { if (!anchor.current?.contains(event.target as Node)) setMenu(false); };
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenu(false); };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [menu]);

  const nav = (items: typeof navigation) => items.map(({ id, name }) => (
    <button className="shell-nav-link" type="button" key={id} aria-current={(workspace === id || workspace === 'library' && id === 'projects') ? 'page' : undefined}
      onClick={() => { setMenu(false); onNavigate(id); }}>{name}</button>
  ));

  return <header className="shell-titlebar">
    <div className="shell-brand" aria-label="HD2Lab | SONALUX">
      <img src={`${import.meta.env.BASE_URL}hd2lab-mark.svg`} alt="" width="23" height="23" />
      <span>HD2Lab</span><strong>SONALUX</strong>
    </div>
    {server && layout !== 'mobile' && <nav className="shell-navigation" aria-label="작업 화면">{nav(navigation)}</nav>}
    <div className="shell-header-actions">
      <ThemeToggle theme={theme} onToggle={toggleTheme} size="compact" />
      <div className="shell-menu-anchor" ref={anchor}>
        <button className="btn ghost shell-menu-toggle" aria-expanded={menu} aria-label="프로젝트 메뉴" data-testid="shell-menu" onClick={() => setMenu((open) => !open)}>
          <Icons.menu size={18} />{layout === 'desktop' && <span>Menu</span>}
        </button>
        {menu && <div className="shell-menu">
          {server && layout === 'mobile' && <nav aria-label="작업 화면">{nav(navigation)}</nav>}
          {!server && <button className="menu-item" onClick={() => { setMenu(false); onNew(); }}>새 프로젝트</button>}
          <button className="menu-item" onClick={() => { setMenu(false); onImport(); }}><Icons.folder size={15} /> JSON 가져오기</button>
          <button className="menu-item" onClick={() => { setMenu(false); onDownloadProject(); }}><Icons.export size={15} /> JSON 내보내기</button>
          <button className="menu-item" onClick={() => { setMenu(false); onAbout(); }}>SONALUX 정보</button>
        </div>}
      </div>
    </div>
  </header>;
}

import { useEffect, useRef, type ReactElement } from 'react';
import { uiMarkup } from './uiMarkup';
import { bootLegacy } from './legacyEngine';

const ROOT_CLASS = 'min-h-screen lg:h-dvh lg:overflow-hidden flex flex-col selection:bg-sky-500/30 selection:text-sky-200';

export default function App(): ReactElement {
  const booted = useRef(false);

  useEffect(() => {
    document.documentElement.lang = 'en';
    document.documentElement.classList.add('dark');
    document.body.className = ROOT_CLASS;
    if (!booted.current) {
      booted.current = true;
      bootLegacy();
    }
  }, []);

  return <div className={ROOT_CLASS} dangerouslySetInnerHTML={{ __html: uiMarkup }} />;
}

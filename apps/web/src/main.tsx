/* Tema salvo (claro/escuro) aplicado antes de desenhar, para não piscar. */
try { const t = localStorage.getItem('uob-theme'); if (t === 'light' || (!t && matchMedia('(prefers-color-scheme: light)').matches)) document.documentElement.classList.add('light'); } catch { /* sem armazenamento */ }
import { createRoot } from 'react-dom/client';
import './styles.css';
import Root from './Root';
document.addEventListener('click', (e) => { // cor do botão muda por ~1 s ao clicar
  const b = (e.target as Element | null)?.closest?.('button');
  if (!b || b.disabled) return;
  b.classList.add('clicked'); window.setTimeout(() => b.classList.remove('clicked'), 1000);
}, true);
createRoot(document.getElementById('root')!).render(<Root />);

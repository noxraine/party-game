import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';

const root = ReactDOM.createRoot(document.getElementById('root')!);

// ?dev=join&step=name|color|ingame|late&vip=1&n=<2..10> — лобби без сокета.
// ?dev=social&step=target|action|confirm|done|poor — социальные действия без сокета.
// Динамический импорт: в dev-превью модуль socket не загружается вообще.
const devPreview = new URLSearchParams(window.location.search).get('dev');
if (devPreview === 'join') {
  import('./components/lobby/LobbyDevPreview').then(({ default: LobbyDevPreview }) => {
    root.render(
      <React.StrictMode>
        <LobbyDevPreview />
      </React.StrictMode>,
    );
  });
} else if (devPreview === 'social') {
  import('./components/SocialDevPreview').then(({ default: SocialDevPreview }) => {
    root.render(
      <React.StrictMode>
        <SocialDevPreview />
      </React.StrictMode>,
    );
  });
} else {
  import('./App').then(({ default: App }) => {
    root.render(
      <React.StrictMode>
        <App />
      </React.StrictMode>,
    );
  });
}

// sw.js кэширует корень '/' (ТВ-страницу) — при базе /p/ не регистрируем.
if (import.meta.env.PROD && import.meta.env.BASE_URL === '/' && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
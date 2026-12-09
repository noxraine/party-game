import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';

const root = ReactDOM.createRoot(document.getElementById('root')!);

const devMode = new URLSearchParams(window.location.search).get('dev');

if (devMode === 'sprites') {
  import('./motion/SpritePreview').then(({ default: SpritePreview }) => {
    root.render(
      <React.StrictMode>
        <SpritePreview />
      </React.StrictMode>,
    );
  });
} else if (devMode === 'lobby') {
  import('./screens/LobbyDevPreview').then(({ default: LobbyDevPreview }) => {
    root.render(
      <React.StrictMode>
        <LobbyDevPreview />
      </React.StrictMode>,
    );
  });
} else if (devMode === 'social') {
  import('./motion/SocialDevPreview').then(({ default: SocialDevPreview }) => {
    root.render(
      <React.StrictMode>
        <SocialDevPreview />
      </React.StrictMode>,
    );
  });
} else if (devMode === 'grid') {
  import('./screens/GridDevPreview').then(({ default: GridDevPreview }) => {
    root.render(
      <React.StrictMode>
        <GridDevPreview />
      </React.StrictMode>,
    );
  });
} else {
  // Динамический импорт: dev-превью не создают socket.io-подключение.
  import('./App').then(({ default: App }) => {
    root.render(
      <React.StrictMode>
        <App />
      </React.StrictMode>,
    );
  });
}

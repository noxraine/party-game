import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

const root = ReactDOM.createRoot(document.getElementById('root')!);

if (new URLSearchParams(window.location.search).get('dev') === 'sprites') {
  import('./motion/SpritePreview').then(({ default: SpritePreview }) => {
    root.render(
      <React.StrictMode>
        <SpritePreview />
      </React.StrictMode>,
    );
  });
} else {
  root.render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}

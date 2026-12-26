// Initial macOS Monterey releases predate the array and cloning APIs used by the editors.
import 'core-js/modules/es.array.at.js';
import 'core-js/modules/es.array.find-last.js';
import 'core-js/modules/web.structured-clone.js';
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './style.css';
import './letopis/desktop.css';
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

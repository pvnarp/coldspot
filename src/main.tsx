import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { ROOT_ERROR_OPTIONS } from './app/rootErrors';
import './app/styles/fonts.css';
import './app/styles/tokens.css';
import './app/styles/layout.css';
import './app/styles/screens.css';
import './app/styles/guided.css';
import './app/styles/coldBase.css';
import './app/styles/coldScreens.css';
import './app/styles/coldAfterPass.css';

const container = document.getElementById('root');
if (container === null) {
  throw new Error('Missing #root element');
}
createRoot(container, ROOT_ERROR_OPTIONS).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

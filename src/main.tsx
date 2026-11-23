import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

// Placeholder entry. Task 24.3 replaces it.
function App(): React.JSX.Element {
  return <h1>Coldspot</h1>;
}

const container = document.getElementById('root');
if (container === null) {
  throw new Error('Missing #root element');
}
createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

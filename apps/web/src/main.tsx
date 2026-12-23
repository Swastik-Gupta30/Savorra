import '@fontsource/rozha-one/400.css';
import '@fontsource-variable/anek-latin/wdth.css';
import './styles/base.css';
import './styles/controls.css';
import './styles/welcome.css';
import './styles/table.css';
import './styles/chat.css';
import './styles/cart.css';
import './styles/orders.css';
import './styles/settings.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app';
import { SessionProvider } from './lib/session';
import { SafetyNet } from './ui/safety-net';
import { SteelDefs } from './ui/steel';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

createRoot(root).render(
  <StrictMode>
    <SteelDefs />
    <SafetyNet>
      <SessionProvider>
        <App />
      </SessionProvider>
    </SafetyNet>
  </StrictMode>,
);

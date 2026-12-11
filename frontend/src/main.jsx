// src/main.jsx
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import axios from 'axios';
import './index.css';
import App from './App.jsx';

// 🛡️ 1. Clear pre-JWT legacy sessions once so users receive a signed cryptographic token
(() => {
  try {
    const rawLocal = localStorage.getItem('aarvi_session');
    if (rawLocal && !JSON.parse(rawLocal)?.access_token) {
      localStorage.removeItem('aarvi_session');
    }
    const rawSession = sessionStorage.getItem('aarvi_session');
    if (rawSession && !JSON.parse(rawSession)?.access_token) {
      sessionStorage.removeItem('aarvi_session');
    }
  } catch {
    localStorage.removeItem('aarvi_session');
    sessionStorage.removeItem('aarvi_session');
  }
})();

// 🛡️ 2. Attach Signed JWT Bearer Token to every outgoing API request automatically
axios.interceptors.request.use(
  (config) => {
    try {
      const saved = localStorage.getItem('aarvi_session') || sessionStorage.getItem('aarvi_session');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed?.access_token) {
          config.headers = config.headers || {};
          config.headers.Authorization = `Bearer ${parsed.access_token}`;
        }
      }
    } catch {
      // Ignore malformed storage
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// 🛡️ 3. Auto-lock & redirect to Login if JWT expires or is tampered with (401)
axios.interceptors.response.use(
  (response) => response,
  (error) => {
    const reqUrl = error?.config?.url || '';
    if (error?.response?.status === 401 && !reqUrl.includes('/auth/login')) {
      localStorage.removeItem('aarvi_session');
      sessionStorage.removeItem('aarvi_session');
      window.location.replace('/');
    }
    return Promise.reject(error);
  }
);

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
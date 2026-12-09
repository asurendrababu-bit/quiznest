import React from 'react';
import {createRoot} from 'react-dom/client';
import '@fontsource-variable/inter';
import App from './App';
import {applyTheme,storedTheme} from './theme';
import './styles.css';
applyTheme(storedTheme());
createRoot(document.getElementById('root')!).render(<React.StrictMode><App/></React.StrictMode>);

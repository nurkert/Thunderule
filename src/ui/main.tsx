import { render } from 'preact';
import { App } from './App';
import { language } from './i18n';
import { init } from './state/actions';
import './styles/tokens.css';
import './styles/app.css';
import './styles/flows.css';
import './styles/log.css';
import './styles/settings.css';
import './styles/features.css';

document.documentElement.lang = language;
render(<App />, document.getElementById('app')!);
void init();

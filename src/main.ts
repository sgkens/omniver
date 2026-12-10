/** Application entrypoint: mounts the root Svelte {@link App} component into `#app`. */
import 'apexcharts/dist/apexcharts.css';
import { mount } from 'svelte';
import App from './App.svelte';
import './index.css';

const target = document.getElementById('app');
if (target) {
  mount(App, { target });
}
